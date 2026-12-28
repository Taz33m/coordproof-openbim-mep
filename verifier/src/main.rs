//! Offline, read-only integrity check for the fixed CoordProof delivery format.
#![forbid(unsafe_code)]
mod inventory;
use inventory::Bundle;
use serde::Deserialize;
use serde::de::{IgnoredAny, MapAccess, Visitor, value::MapAccessDeserializer};
use sha2::{Digest, Sha256};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MANIFEST: &str = "build-manifest.json";
const FILES: [&str; 5] = [
    "project.normalized.json",
    "project-summary.json",
    "project.ifc",
    "ifc-entity-summary.md",
    "openbim-semantic-inventory.csv",
];
const SCHEMA: &str = "https://taz33m.github.io/coordproof-openbim-mep/schema/project-spec-v1.json";
const MAX_MANIFEST: u64 = 65536;

// Serde derives normally accept structs encoded as positional arrays. The
// wire format permits only JSON objects, even for nested artifact records.
struct Object<T>(T);
impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct ObjectVisitor<T>(std::marker::PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for ObjectVisitor<T> {
            type Value = Object<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<M: MapAccess<'de>>(
                self,
                map: M,
            ) -> std::result::Result<Self::Value, M::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Object)
            }
        }
        d.deserialize_map(ObjectVisitor(std::marker::PhantomData))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    format_version: u8,
    schema_version: u8,
    profile: String,
    project_id: String,
    generator: Object<Generator>,
    artifacts: [Object<Artifact>; 5],
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Generator {
    name: String,
    version: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Artifact {
    path: String,
    size_bytes: u64,
    sha256: String,
}

#[derive(Deserialize)]
struct Project {
    project_id: String,
}
#[derive(Deserialize)]
struct Occurrence {
    ports: Vec<IgnoredAny>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Contract {
    #[serde(rename = "$schema")]
    schema: String,
    schema_version: u8,
    project: Object<Project>,
    units: String,
    #[serde(rename = "spatial")]
    _spatial: IgnoredAny,
    #[serde(rename = "requirements")]
    _requirements: IgnoredAny,
    systems: Vec<IgnoredAny>,
    asset_types: Vec<IgnoredAny>,
    occurrences: Vec<Object<Occurrence>>,
    artifacts: Vec<IgnoredAny>,
    connections: Vec<IgnoredAny>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Summary {
    project_id: String,
    units: String,
    schema_version: u8,
    system_count: usize,
    asset_type_count: usize,
    artifact_count: usize,
    occurrence_count: usize,
    connection_count: usize,
    declared_port_count: usize,
    catalog_record_count: usize,
}

impl Contract {
    fn summary(self, id: &str) -> Result<Summary> {
        if self.schema != SCHEMA
            || self.schema_version != 1
            || self.units != "millimeters"
            || self.project.0.project_id != id
        {
            return Err("contract does not match the v1 manifest".into());
        }
        Ok(Summary {
            project_id: self.project.0.project_id,
            units: self.units,
            schema_version: self.schema_version,
            system_count: self.systems.len(),
            asset_type_count: self.asset_types.len(),
            artifact_count: self.artifacts.len(),
            occurrence_count: self.occurrences.len(),
            connection_count: self.connections.len(),
            declared_port_count: self
                .occurrences
                .iter()
                .map(|Object(item)| item.ports.len())
                .sum(),
            catalog_record_count: self.asset_types.len() + self.artifacts.len(),
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::with_capacity(64), |mut s, b| {
        write!(s, "{b:02x}").unwrap();
        s
    })
}

// Parse metadata and hash the very same bytes. Never reopen a file by a
// name supplied by the delivery manifest.
struct Checked<R> {
    source: R,
    digest: Sha256,
    size: u64,
}
impl<R: Read> Read for Checked<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let count = self.source.read(buf)?;
        self.digest.update(&buf[..count]);
        self.size += count as u64;
        Ok(count)
    }
}

fn verify(path: &Path, trusted: Option<&str>) -> Result<(String, String)> {
    let bundle = Bundle::open(path)?;
    let mut bytes = Vec::new();
    bundle
        .file(MANIFEST)?
        .take(MAX_MANIFEST + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_MANIFEST {
        return Err("manifest exceeds 64 KiB".into());
    }
    let digest = hex(&Sha256::digest(&bytes));
    if trusted.is_some_and(|value| value != digest) {
        return Err("trusted manifest digest mismatch".into());
    }
    let Object(manifest): Object<Manifest> = serde_json::from_slice(&bytes)?;
    let id = manifest.project_id;
    if manifest.format_version != 1
        || manifest.schema_version != 1
        || manifest.profile != "evidence"
        || manifest.generator.0.name != "coordproof"
        || manifest.generator.0.version.trim().is_empty()
        || !id.starts_with(|c: char| c.is_ascii_lowercase())
        || id.split('_').any(|s| {
            s.is_empty()
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
    {
        return Err("invalid v1 manifest metadata".into());
    }
    let mut expected = None;
    let mut reported = None;
    for name in FILES {
        let record = manifest
            .artifacts
            .iter()
            .map(|Object(record)| record)
            .find(|r| r.path == name)
            .ok_or_else(|| format!("manifest must list {name} once"))?;
        let file = bundle.file(name)?;
        if record.size_bytes == 0 || file.metadata()?.len() != record.size_bytes {
            return Err(format!("size mismatch for {name}").into());
        }
        let mut reader = Checked {
            source: file.take(record.size_bytes.saturating_add(1)),
            digest: Sha256::new(),
            size: 0,
        };
        match name {
            "project.normalized.json" => {
                let Object(contract): Object<Contract> =
                    serde_json::from_reader(BufReader::new(&mut reader))?;
                expected = Some(contract.summary(&id)?);
            }
            "project-summary.json" => {
                let Object(actual): Object<Summary> =
                    serde_json::from_reader(BufReader::new(&mut reader))?;
                reported = Some(actual);
            }
            _ => {
                io::copy(&mut reader, &mut io::sink())?;
            }
        }
        if reader.size != record.size_bytes || hex(&reader.digest.finalize()) != record.sha256 {
            return Err(format!("SHA-256 or size mismatch for {name}").into());
        }
    }
    if reported != expected {
        return Err("project summary mismatch".into());
    }
    bundle.recheck()?;
    Ok((id, digest))
}

// Verify independent deliveries with bounded parallelism. Join in input
// order so diagnostics and reported digests are stable even on failures.
fn batch(paths: Vec<PathBuf>) -> Result<()> {
    if paths.is_empty()
        || paths
            .iter()
            .any(|p| p.as_os_str().as_encoded_bytes().starts_with(b"-"))
    {
        return Err(USAGE.into());
    }
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get().min(4));
    let mut failed = 0;
    for block in paths.chunks(workers) {
        std::thread::scope(|scope| {
            let tasks = block
                .iter()
                .map(|path| scope.spawn(move || verify(path, None).map_err(|e| e.to_string())))
                .collect::<Vec<_>>();
            for (path, task) in block.iter().zip(tasks) {
                match task.join() {
                    Ok(Ok((id, digest))) => println!("OK {path:?} {id} {digest}"),
                    Ok(Err(error)) => {
                        failed += 1;
                        // Metadata errors can contain line breaks from JSON keys.
                        println!("FAIL {path:?} {}", error.escape_debug())
                    }
                    Err(_) => {
                        failed += 1;
                        println!("FAIL {path:?} worker stopped")
                    }
                }
            }
        });
    }
    if failed > 0 {
        return Err(format!("{failed} of {} deliveries failed", paths.len()).into());
    }
    println!(
        "Integrity verified for {} deliveries. Publisher identities are unverified.",
        paths.len()
    );
    Ok(())
}

const USAGE: &str = "Usage: coordproof-verify DIRECTORY [--manifest-sha256 HEX]\n       coordproof-verify --batch DIRECTORY...\nChecks inventory, sizes, hashes, project identity and summary.\nUse coordproof verify --rebuild for formal IFC validation and reproduction.";
fn run() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    let first = args.next().ok_or(USAGE)?;
    if (first == "--help" || first == "-h" || first == "--version") && args.len() != 0 {
        return Err(USAGE.into());
    }
    if first == "--help" || first == "-h" {
        println!("{USAGE}");
        return Ok(());
    }
    if first == "--version" {
        println!("coordproof-verify {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if first == "--batch" {
        return batch(args.map(PathBuf::from).collect());
    }
    let path = PathBuf::from(first);
    let trusted = match args.next() {
        None => None,
        Some(flag) if flag == "--manifest-sha256" => Some(
            args.next()
                .and_then(|a| a.into_string().ok())
                .ok_or(USAGE)?,
        ),
        Some(_) => return Err(USAGE.into()),
    };
    if args.next().is_some() {
        return Err(USAGE.into());
    }
    let (id, digest) = verify(&path, trusted.as_deref())?;
    println!("Integrity verified for {id} (5 artifacts)\nManifest SHA-256: {digest}");
    if trusted.is_none() {
        println!("No external manifest digest supplied. Publisher identity is unverified.")
    }
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("coordproof-verify: {}", e.to_string().escape_debug());
            ExitCode::FAILURE
        }
    }
}
