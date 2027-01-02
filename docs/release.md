# Use CoordProof 1.2.1

Start with the [release files](https://github.com/Taz33m/coordproof-openbim-mep/releases/tag/v1.2.1).
The electrical sample has 16 occurrences and 24 ports. The mechanical
sample has 40 occurrences and 51 ports. Each directory contains a project
contract, an IFC model, a summary, two reports and a manifest.

## Check the downloads

Download all ten named assets, including `SHA256SUMS`, into an empty
directory. GitHub's automatic source code links are separate. With the GitHub
CLI, the following command downloads just the named assets.

```sh
gh release download v1.2.1 --repo Taz33m/coordproof-openbim-mep --dir coordproof-1.2.1
cd coordproof-1.2.1
shasum -a 256 -c SHA256SUMS
```

On Linux you can also use `sha256sum -c SHA256SUMS`. Continue only if all
nine lines say `OK`. The checksums detect damaged downloads. They establish
authenticity only if you already trust the checksum file.

```sh
tar -xzf coordproof-1.2.1-electrical-evidence.tar.gz
tar -xzf coordproof-1.2.1-mechanical-evidence.tar.gz
tar -xzf coordproof-1.2.1-revision-review.tar.gz
unzip -q coordproof-1.2.1-browser.zip
```

Keep each directory free of extra files, including hidden desktop metadata.

## Run the browser app offline

`coordproof-1.2.1-browser.zip` holds the same app as the
[hosted version](https://taz33m.github.io/coordproof-openbim-mep/app/) at this
release. Use it for confidential models or to keep one version through a
project. It needs Python 3.11 or later to serve the files.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --protocol HTTP/1.1 --directory coordproof-1.2.1-browser/website
```

Open <http://127.0.0.1:8000/> and try the sample models. Expect one new, one
resolved and two persistent pairs. The included `README.md` covers Windows and BCF exports.
The hosted app follows `main` and can change between releases.

## Review the revision example

Open `coordproof-1.2.1-revision-review/review.html` in any modern browser.
Select **New** and expand the pump skid pair. The same archive includes
the baseline and current clash reports and the machine-readable comparison.
This example runs offline. Only the two six-file evidence directories go
through the Rust integrity verifier.

## Inspect a delivery offline

Set `platform=macos-arm64` for Apple Silicon or `platform=linux-x86_64`
for x86-64 Linux. Run the following commands from the download directory.

```sh
platform=macos-arm64
tar -xzf "coordproof-verify-1.2.1-$platform.tar.gz"
verifier="./coordproof-verify-1.2.1-$platform/coordproof-verify"
"$verifier" --batch coordproof-1.2.1-*-evidence
```

Expect two `OK` lines with project IDs and manifest digests, in the order
the directories were passed. A failure returns a nonzero exit code. To
check one delivery against a manifest SHA-256 received separately from a
trusted sender, set `EXPECTED` to that lowercase digest and run this command.

```sh
"$verifier" coordproof-1.2.1-electrical-evidence --manifest-sha256 "$EXPECTED"
```

The Rust verifier checks file inventory, hashes, lengths and project summary
metadata. It never evaluates IFC geometry. A sender who can change both the
files and the unsigned manifest can change the result of an unpinned check.

## Reproduce both IFC models

Use CPython 3.11 in a fresh environment with access to the Python package
index. The portable wheel needs neither a Rust toolchain nor desktop CAD.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r coordproof-1.2.1-requirements.txt coordproof_openbim_mep-1.2.1-py3-none-any.whl
.venv/bin/python -m pip check
.venv/bin/coordproof --version
export SOURCE_DATE_EPOCH=0
.venv/bin/coordproof verify coordproof-1.2.1-electrical-evidence --rebuild
.venv/bin/coordproof verify coordproof-1.2.1-mechanical-evidence --rebuild
```

Both checks must report `byte-identical rebuild`. This exercises the
ProjectSpec rules and formal IFC validation. To check a real handoff,
include `--project APPROVED.json` with a separately retained approved
contract. An internal rebuild alone cannot establish which design you approved.

## Compare clash reports

After installing the wheel, regenerate the example review in the download
directory. Both source reports contain three clashes.

```sh
sample=coordproof-1.2.1-revision-review
.venv/bin/coordproof compare "$sample/baseline.json" "$sample/current.json" -o review.html
cmp review.html "$sample/review.html"
```

Expect one new, two persistent and one resolved pair. See the
[comparison guide](../examples/revisions/README.md) for your own IFC revisions,
matching requirements and CI exit codes.

## Compatibility in the 1.x series

| Interface | What you can depend on |
| --- | --- |
| Portable Python CLI | CPython 3.11 and 3.12. Use POSIX directory handles on Linux or macOS. Publication on Windows is unsupported. |
| ProjectSpec | [v1 schema](../spec/project.schema.json) and semantic rules. Millimetres, supported IFC classes, geometry and port hosts. Breaking contract changes require a new major version. |
| Evidence | Format 1, exactly [six filenames](../README.md#installable-cli), SHA-256 over the five payloads and project-scoped identities. Require exit code 0. Human-readable diagnostics can change. |
| Reproduction | Match the generator, IfcOpenShell and timestamp. The release samples use CoordProof 1.2.1, IfcOpenShell 0.8.5 and epoch 0. Byte identity across generator versions is outside the contract. |
| Report JSON | `coordproof review` reads CLI comparison schema 1.0 and `coordproof-browser-v2`. A new format identifier marks an incompatible change. |
| Browser app | Tested in Chrome, with WebKit spot checks. Envelope, thermal and field report formats are previews and can change in a minor release. |
| Offline binary | Apple Silicon macOS and glibc Linux x86-64, tested on macOS 15 and Ubuntu 24.04. A 64 KiB manifest limit applies. See the [verifier](../verifier/README.md) for details. |

Keep v0.2.0 deliveries as received. They support inventory and source checks.
Their original IFC property order can differ on rebuild. Create a separate
v1 baseline from your approved contract as described in the
[upgrade workflow](workflow.md#verify-a-delivery).

The checkout-only `core` and `full` profiles target one reference room.
The [benchmarks](../benchmarks/README.md) list the real IFC projects tested.
The [limitations](limitations.md) explain the scope of geometry checks,
the experimental OpenCAD integration and the engineering review still required.

## Build the release from a tagged checkout

Use a fresh checkout and empty output paths. The Python distribution contains
the portable CLI. Use the full repository for Rust, benchmarks and desktop tools.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install 'build>=1.2,<2'
.venv/bin/python release/package.py python build/release-python
.venv/bin/python release/package.py native build/release-native
```

The native step needs stable Rust with edition 2024 support. The
[distribution workflow](../.github/workflows/distribution.yml) exercises
both platforms. It compares a direct wheel with one rebuilt from the source
distribution, tests installation and reproduction outside the checkout,
then unpacks and exercises each standalone verifier against the samples
and altered copies. Compiler and build backend versions may affect package
bytes. Use the published checksums for the published files.
