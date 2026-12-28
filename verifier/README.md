# CoordProof standalone verifier

Check a six-file evidence directory on macOS or Linux without Python, a CAD
application or a network connection. Build the executable from the repository
root using a stable Rust toolchain with edition 2024 support.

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

For complete validation and reproduction, use
`coordproof verify build/electrical --project source.json --rebuild` with
the generating Python toolchain and timestamp. The Python command also
validates ProjectSpec semantics and canonical JSON.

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
