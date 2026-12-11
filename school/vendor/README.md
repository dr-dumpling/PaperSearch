# Prebuilt wheels of dependencies PyPI has only as source

PaperSearch installs the school subscription download backend without building anything on the user's computer:
it packs the backend into a wheel itself (`src/management/school/wheel.ts`) and installs it with
`uv pip install --no-build`, so every dependency comes as one of PyPI's wheels. A dependency that PyPI publishes only
as a source package gets its wheel here, built once from that source package and kept unchanged; the installer
installs every wheel in this folder by its file.

| Wheel | Needed by | Built from | License |
|---|---|---|---|
| `proxy_tools-0.1.0-py3-none-any.whl` | pywebview (the progress and settings window) | `proxy_tools-0.1.0.tar.gz` from PyPI (SHA-256 `ccb3751f529c047e2d8a58440d86b205303cf0fe8146f784d1cbcd94f0a28010`), unchanged, with `uv build --wheel` | MIT (Jonathan Tushman; its repository's LICENSE.txt is BSD); its code is adapted from Werkzeug (© 2013 Armin Ronacher, BSD): `LICENSE-proxy_tools` |

To add one: download the source package from PyPI, compare its SHA-256 with PyPI's, build it with
`uv build --wheel`, put the wheel here, add its row above, and add its checksum to `tests/services/schoolWheel.test.ts`.
Put its license texts beside it as `LICENSE-<name>` (the name as the wheel's file has it), list that file in
`pyproject.toml`'s `license-files`, and name the dependency in `NOTICE`: the npm package and the backend's wheel
then carry it.
