//! Open directories a component at a time. Every file access stays relative
//! to the same directory handle, even when the caller's path is replaced.
use std::collections::BTreeMap;
use std::fs::File;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

use rustix::fs::{self, AtFlags, Dir, FileType, Mode, OFlags};

use super::{FILES, MANIFEST, Result};

#[derive(PartialEq, Debug)]
struct Identity {
    device: u64,
    inode: u64,
    bytes: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

fn identity(file: &File) -> Result<Identity> {
    let info = file.metadata()?;
    if !info.is_file() {
        return Err("expected regular file".into());
    }
    Ok(Identity {
        device: info.dev(),
        inode: info.ino(),
        bytes: info.len(),
        modified: (info.mtime(), info.mtime_nsec()),
        changed: (info.ctime(), info.ctime_nsec()),
    })
}

fn member(directory: &File, name: &str) -> Result<File> {
    let before = fs::statat(directory, name, AtFlags::SYMLINK_NOFOLLOW)?;
    if !FileType::from_raw_mode(before.st_mode).is_file() {
        return Err(format!("expected regular file: {name}").into());
    }
    let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK;
    let file = File::from(fs::openat(directory, name, flags, Mode::empty())?);
    let after = fs::fstat(&file)?;
    if !FileType::from_raw_mode(after.st_mode).is_file()
        || before.st_dev != after.st_dev
        || before.st_ino != after.st_ino
    {
        return Err(format!("changed while opening {name}").into());
    }
    Ok(file)
}

fn inventory(directory: &File) -> Result<BTreeMap<String, Identity>> {
    let mut states = BTreeMap::new();
    for item in Dir::read_from(directory)? {
        let entry = item?;
        let name = entry.file_name().to_str()?;
        if name == "." || name == ".." {
            continue;
        }
        if name != MANIFEST && !FILES.contains(&name) {
            return Err(format!("unexpected evidence entry {name:?}").into());
        }
        states.insert(name.to_string(), identity(&member(directory, name)?)?);
    }
    for name in FILES.into_iter().chain([MANIFEST]) {
        if !states.contains_key(name) {
            return Err(format!("missing {name}").into());
        }
    }
    Ok(states)
}

pub struct Bundle {
    directory: File,
    initial: BTreeMap<String, Identity>,
}

impl Bundle {
    pub fn open(path: &Path) -> Result<Self> {
        if path.as_os_str().is_empty() {
            return Err("empty bundle path".into());
        }
        let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let mut directory = File::from(fs::open(
            if path.is_absolute() { "/" } else { "." },
            flags,
            Mode::empty(),
        )?);
        for component in path.components() {
            directory = File::from(fs::openat(
                &directory,
                component.as_os_str(),
                flags,
                Mode::empty(),
            )?);
        }
        let initial = inventory(&directory)?;
        Ok(Self { directory, initial })
    }

    pub fn file(&self, name: &str) -> Result<File> {
        let expected = self.initial.get(name).ok_or("unrecognized bundle entry")?;
        let handle = member(&self.directory, name)?;
        if identity(&handle)? != *expected {
            return Err(format!("{name} changed during verification").into());
        }
        Ok(handle)
    }

    pub fn recheck(&self) -> Result<()> {
        if inventory(&self.directory)? != self.initial {
            return Err("bundle changed during verification".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs as disk;

    #[test]
    fn pinned_inventory_rejects_mid_read_swaps() {
        // Use an exclusive test directory without following the macOS /tmp link.
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("coordproof-test-{}", std::process::id()));
        disk::create_dir(&root).unwrap();
        for name in FILES.into_iter().chain([MANIFEST]) {
            disk::write(root.join(name), b"first").unwrap();
        }
        let bundle = Bundle::open(&root).unwrap();
        bundle.recheck().unwrap();
        assert!(bundle.file("../outside").is_err());
        let replace = root.join("replacement");
        disk::write(&replace, b"other").unwrap();
        disk::rename(replace, root.join("project.ifc")).unwrap();
        assert!(bundle.file("project.ifc").is_err());
        assert!(bundle.recheck().is_err());
        disk::remove_dir_all(&root).unwrap();
    }
}
