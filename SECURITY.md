# Security Policy

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use GitHub's private
vulnerability reporting feature when enabled, or contact the repository owner
privately through their GitHub profile. Include affected files, impact,
reproduction steps, and a minimal proof of concept.

Maintainers will acknowledge a complete report, assess impact, coordinate a fix,
and publish an advisory when appropriate. No fixed response-time SLA is promised.

## Security boundaries

CoordProof processes complex IFC, STEP, STL, DXF, PDF, FCStd, and script inputs.
Treat files from untrusted sources as potentially hostile:

- run imports and desktop CAD applications in an isolated environment;
- do not execute contributed Python, FreeCAD macros, OpenSCAD, or OpenCAD agent
  output without review;
- apply CPU, memory, file-size, and execution-time limits in hosted services;
- never expose FreeCAD, QCAD, OpenSCAD, or the optional OpenCAD service directly
  to the internet;
- keep API keys and project/client data outside the repository.

The example mechanical-room package is synthetic and contains no customer data.

## Temporary Pillow source pin

The reference tools and the `full` and `dev` extras use a SHA-256 pinned
[Pillow source revision](https://github.com/python-pillow/Pillow/commit/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08).
It includes the fixes in 13.0.0 and the subsequent
[ImageMath correction](https://github.com/python-pillow/Pillow/pull/10641)
for [GHSA-rr9w-vmjp-9cg9](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9).
The upstream version string `13.1.0.dev0` covers multiple source revisions.
Keep the archive URL and checksum together. The release constraint alone
cannot select the patched revision.

Builds need a native compiler and development libraries for JPEG, zlib
and FreeType. On Ubuntu install `build-essential libjpeg-dev zlib1g-dev
libfreetype6-dev`. On macOS use Xcode Command Line Tools and native Homebrew
libraries for the same CPU architecture as Python.

On Macs with both Intel and Apple Silicon libraries, an incompatible optional
OpenJPEG library can prevent `PIL.Image` from loading. CoordProof needs no
JPEG 2000 codec. To rebuild just Pillow without that codec, run the following
inside the active virtual environment from the checkout root.

```sh
python -m pip install --force-reinstall --no-deps -C jpeg2000=disable \
  "$(grep '^Pillow @ ' requirements.txt)"
python -m pip check
python -c 'from PIL import Image, ImageFont; ImageFont.load_default(size=20)'
```

Move back to a stable wheel when a release includes this fix. Update the
requirements, extras, constraints, and regression test together. Verify the
review images and release evidence before switching. The temporary direct
URL is suitable for checkout and GitHub installs. Replace it before a PyPI
upload.
