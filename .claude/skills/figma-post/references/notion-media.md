# Attach the slides to the Notion row (step 8)

Why: on 2026-12-07 a LinkedIn carousel went out as a text-only post. Its slides lived only in
Figma and the Notion row's Media was empty. The scheduler now marks a Ready Carousel or
Infographic row with empty Media as Failed, so a piece without its slides never posts at all.
This step is what puts them there.

Content data source: `collection://36aeedc9-595f-81f9-88f2-000b60546d69`. `Media` is a files
property; `Type` (select) says Carousel / Infographic; `Platform` (multi-select) says which
size the row needs.

## 1. Export (Figma `download_assets`)

One call per slide frame, in slide order:

```
download_assets  fileKey: U2HIUwTWDYWL7EwSKCDpLd  nodeId: <frame id>
                 defaultFormat: png  defaultScale: <scale>  sessionId: <session>
```

| Row platform         | Figma row   | Frame       | Scale | File        |
|----------------------|-------------|-------------|-------|-------------|
| LinkedIn, Instagram  | 4x5         | 1000×1250   | 1.08  | 1080×1350   |
| Twitter (X)          | x           | 1300×1080   | 1     | 1300×1080   |
| Story                | story       | 1080×1920   | 1     | 1080×1920   |

Download the `export` URL right away (it is short-lived) into the session scratchpad as
`slide-01.png`, `slide-02.png`… (zero-padded so the order survives sorting). Check the pixel
size of every file before going on:

```
python -c "import struct,sys;[print(f,struct.unpack('>II',open(f,'rb').read()[16:24])) for f in sys.argv[1:]]" slide-*.png
```

Pick the frames from the version Juan approved last. When a page has an old section and a new
one ("Carousel" and "Carousel v2"), the newer approved one wins; say which one in the hand-back.

## 2. Upload and attach — in one go

Upload slots expire after about 10 minutes. Create, send and attach without pausing for Juan.

For each slide, in order:

1. `notion-create-file-upload` with `filename: "slide-01.png"` (omit `content_type`).
2. Send exactly one multipart POST of the bytes to the returned `upload_url`, with every header
   in `upload_headers`, file in the `file` field:
   ```
   curl -f -X POST "<upload_url>" -H "<header>: <value>" ... -F "file=@slide-01.png;type=image/png"
   ```
3. Keep the upload `id`.

Then one `notion-update-page` per row:

```
command: update_properties
page_id: <row>
properties: { "Media": [
  {"type": "file_upload", "file_upload": {"id": "<slide-01 id>"}},
  {"type": "file_upload", "file_upload": {"id": "<slide-02 id>"}},
  ...
] }
```

Setting Media replaces the whole list: include every slide, in order. The same upload ids can
go on several rows that use the same size (the LinkedIn row and the Instagram row).

## 3. Check

`notion-fetch` the row: Media lists every slide, in order, with the right count. Leave Status
alone (setting Ready is Juan's approval, not this skill's job).

If the row was already Scheduled before the slides were attached, nothing more is needed: within
five minutes the scheduler uploads the new slides and swaps them into the scheduled post. Juan does
not need to touch the Status. (Setting a row back to Ready also works now: the scheduler deletes
the old post first, so it no longer makes a duplicate.)
