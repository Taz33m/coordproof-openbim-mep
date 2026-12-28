# CoordProof standalone verifier

Check a six-file evidence directory on macOS or Linux without Python, a CAD
application or a network connection. In the extracted release directory run
`./coordproof-verify /path/to/delivery`. A successful check prints the project
ID and the manifest digest. See the
[release guide](https://github.com/Taz33m/coordproof-openbim-mep/blob/v1.1.0/docs/release.md)
for download checks and sample deliveries.

## Build from source

Use a stable Rust toolchain with edition 2024 support at the repository root.

The commands below use two sample deliveries. If you already have a delivery,
substitute its directory for `build/electrical`. To generate both samples,
install the [Python CLI](../README.md#installable-cli) and run these commands
from the project root.

```sh
.venv/bin/coordproof build examples/electrical_room/electrical_room.project.json --output build/electrical
.venv/bin/coordproof build spec/mechanical_room.project.json --output build/mechanical
```

```sh
cargo build --release --locked --manifest-path verifier/Cargo.toml --target-dir build/rust
build/rust/release/coordproof-verify build/electrical
```

The command prints the project ID and the SHA-256 of the manifest. It exits
with code 0 on success and 1 on failure. To check against a trusted digest
from the sender, supply it through a separate authenticated channel.

```sh
build/rust/release/coordproof-verify build/electrical --manifest-sha256 "$EXPECTED"
```

## Multiple deliveries

```sh
build/rust/release/coordproof-verify --batch build/electrical build/mechanical
```

Batch mode processes up to four directories at once, with a lower limit on
machines that report fewer available processors. It emits an `OK` or `FAIL`
line per input in argument order and returns 1 if any check fails. Use a
single-directory invocation to require a trusted digest. Batch mode rejects
options and paths beginning with a dash. Prefix such paths with `./`.

## Scope

- Opens the directory one component at a time and rejects symbolic links.
  Requires exactly the six regular files, a v1 manifest of at most 64 KiB,
  and one record for each artifact. Only the fixed filenames are opened.
- Streams the five artifacts through SHA-256, checks sizes and verifies
  the directory inventory again after reading. No delivery file is written.
- Compares project ID, schema, units and summary counts against the enclosed
  contract. This is an integrity check. It does not execute ProjectSpec
  semantic rules, parse IFC geometry, or reproduce the bundle.
- An unsigned manifest can be replaced together with its files. A trusted
  manifest digest detects such changes. Its trust depends on how it arrived.

For complete validation, use the Python CLI with the matching approved
ProjectSpec, generating toolchain and timestamp. It also validates ProjectSpec
semantics and canonical JSON. For the electrical sample only, run

```sh
.venv/bin/coordproof verify build/electrical --project examples/electrical_room/electrical_room.project.json --rebuild
```

## Tests

Run `cargo test --locked --manifest-path verifier/Cargo.toml --target-dir build/rust`. After building
the release binary, run the cross-language checks on real Python deliveries.

```sh
python verifier/check_deliveries.py build/rust/release/coordproof-verify \
  build/electrical build/mechanical
```

The checks alter private copies, including symlink and FIFO substitutions,
invalid manifest records and a jointly modified IFC and manifest. The
original directories remain unchanged.
