# Sixty5 IFC collision benchmark

Compare ventilation and electrical flow segments with the same 354 structural
beams from the Sixty5 residential project. Both runs use the strict collision
mode of the public CLI with a shared coordinate frame. Only the element count
limit changes from the defaults, to 8,000 per side.

## Reference measurements

Three fresh processes per case on macOS arm64 with CPython 3.11.12 and
IfcOpenShell 0.8.5. Each cell shows median elapsed seconds and maximum peak
resident memory for the three CLI processes.

| IFC2X3 flow segments | Candidate pairs | Collisions | One worker | Four workers |
| --- | ---: | ---: | ---: | ---: |
| Ventilation, 5,234 | 1,852,836 | 4 | 9.344 s / 1,426 MiB | 6.716 s / 1,699 MiB |
| Electrical, 7,389 | 2,615,706 | 20 | 8.763 s / 1,218 MiB | 5.855 s / 1,445 MiB |

[One worker](sixty5-macos-arm64.json) and [four workers](sixty5-macos-arm64-4workers.json)
returned identical GlobalId pairs. Within each configuration the full JSON
reports matched byte for byte. The report records the worker count, so
its hash varies between configurations. Four workers reduced elapsed time
and increased memory in this sample. Host load and file caching affect
timing. These measurements are examples, not performance guarantees.

For all 24 reported pairs, a separate check loaded world-space boundary
representations and computed a solid intersection using Open CASCADE.
The smallest intersections were 32,170 mm³ for ventilation and 2,212 mm³
for electrical. This confirms overlap in the submitted geometry. The check
uses the same IFC reader and does not establish that every possible clash
has been found or that each overlap requires a design change.

## Reproduce

Use a disposable Linux or macOS environment with enough memory for large IFC
inputs. The first command installs the pinned toolchain, including CadQuery
for the solid check. See [build prerequisites](../SECURITY.md#temporary-pillow-source-pin).
From the checkout root, run the following in a virtual environment.

```sh
python -m pip install -c constraints-release.txt -r requirements.txt
python -m pip install --no-deps -e .
python benchmarks/sixty5.py build/sixty5 --download --solids
python benchmarks/sixty5.py build/sixty5 --workers 4
```

Only `--download` makes network requests. It fetches about 219 MB and checks
every input against a fixed size and SHA-256 before parsing. Keep the three
files under `build/sixty5` for offline runs. The normal test suite never
fetches external models. The benchmark checks the selected population,
candidate count, exact colliding pair set and report reproducibility.
Each CLI process has a 180-second deadline. The optional geometry check is
outside the timing and RSS measurements.

## Model attribution

The [Sixty5 model card](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/sixty5/model_card.md)
credits Selahattin Doelger and links to [SDK S1, buildingSMART Community](https://github.com/buildingsmart-community/Community-Sample-Test-Files/tree/main/IFC%202.3.0.1%20(IFC%202x3)/SDK%20-%20S1).
IFC-Bench lists the three unmodified models under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See the [dataset notice](https://huggingface.co/datasets/ifc-bench/ifc-bench/blob/2cf7ed638dda9e2e5ab8ffbf235d66c938ad6bc1/projects/sixty5/license.txt).
The repository stores measurements and fingerprints only.

## Batch verification

On macOS arm64, the release build of the Rust verifier took 100.249 ms to
check 32 directories in separate processes and 9.595 ms in one batch.
These are medians over seven runs, following a warm-up, with 16 copies
of each sample bundle. The benchmark alternates execution order, excludes
copying time and requires identical manifest digests in input order.
The same checks run in both modes. The gain includes amortized process
startup and bounded concurrency. Larger models and slower storage can
change the result substantially.

After building both deliveries and the [Rust verifier](../verifier/README.md),
run the benchmark from the repository root.

```sh
python benchmarks/verify_batch.py build/rust/release/coordproof-verify \
  build/electrical build/mechanical
```

## Controlled revision check

With the models downloaded above and the CLI installed, run
`python benchmarks/sixty5_revision.py build/sixty5`. This test uses the
same pinned Sixty5 ventilation and structural inputs. In temporary storage
it swaps the shape and placement of two flow segments while retaining their
GlobalIds. It checks both versions against the same 354 beams, compares the
reports and checks the exact identities of one new, three persistent and
one resolved pair. Both versions have four collisions. The second version
is a controlled edit of the attributed dataset, not a field-issued revision.
