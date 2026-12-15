# Reference Corpora Manifest (`corpora/`)

To keep the public `showroom-harness` Git repository lightweight, clean, and fully respectful of third-party book and screenplay copyrights, **no copyrighted commercial texts are committed into Git**.

Instead:
1. All unit tests (`npm test`) run **100% offline** using built-in synthetic fixtures with zero external corpus dependencies.
2. `MANIFEST.json` records the exact filenames, byte sizes, categories, and `SHA-256` checksums of all **26 non-NSFW reference texts** (`15.80 MB`) used in our cross-genre evaluations (excluding all private drafts and all mature/R18 texts).
3. Course instructors or local developers who possess the separate course attachment archive (`showroom-corpora-screenplays-26files-course-attachment.zip`) can extract it into `corpora/screenplays/` (which is `.gitignore`'d) and run:

```bash
# Verify byte-for-byte SHA-256 integrity against MANIFEST.json
npm run verify:corpora

# Run Danmaku Reader v3 tests directly against the real local reference corpora
SHOWROOM_CORPORA_DIR=./corpora/screenplays node --test packages/danmaku-reader/tests/danmaku_v3.test.mjs
```
