import { PDFDocument } from 'pdf-lib'

export function extractFiles(prop) {
  if (!prop || prop.type !== 'files' || !Array.isArray(prop.files)) return []
  return prop.files
    .map(f => {
      if (f.type === 'file') return { name: f.name, url: f.file?.url }
      if (f.type === 'external') return { name: f.name, url: f.external?.url }
      return null
    })
    .filter(f => f && f.url)
}

async function downloadFile(file, fetchImpl) {
  const downloadRes = await fetchImpl(file.url)
  if (!downloadRes.ok) {
    throw new Error(`Failed to download Notion file ${file.name}: ${downloadRes.status}`)
  }
  const mimeType = downloadRes.headers.get('content-type') || 'application/octet-stream'
  const buffer = await downloadRes.arrayBuffer()
  return { name: file.name, mimeType, buffer }
}

async function uploadBuffer({ name, mimeType, buffer }, pb) {
  const { media_id, upload_url } = await pb.createUploadUrl({
    mime_type: mimeType,
    size_bytes: buffer.byteLength,
    name
  })
  await pb.uploadMedia({ uploadUrl: upload_url, mimeType, buffer })
  return media_id
}

export async function uploadNotionFilesToPostBridge(files, { pb, fetchImpl = fetch }) {
  const mediaIds = []
  for (const file of files) {
    mediaIds.push(await uploadBuffer(await downloadFile(file, fetchImpl), pb))
  }
  return mediaIds
}

const isPdfName = (name = '') => name.toLowerCase().endsWith('.pdf')
const isPng = (bytes) => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47

// One PDF page per picture, each page the picture's own size, in the order given.
export async function buildCarouselPdf(images) {
  const doc = await PDFDocument.create()
  for (const img of images) {
    const bytes = new Uint8Array(img.buffer)
    const embedded = isPng(bytes) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes)
    const page = doc.addPage([embedded.width, embedded.height])
    page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height })
  }
  return doc.save()
}

// LinkedIn shows several loose pictures as a grid; a carousel has to be one PDF document.
export function needsLinkedInPdf({ type, platforms, files }) {
  return type === 'Carousel' && platforms.includes('LinkedIn') && files.length >= 2 && !files.some(f => isPdfName(f.name))
}

// Uploads a row's Media. For a LinkedIn carousel the slides become one PDF for LinkedIn;
// any other platform on the same row still gets the pictures.
// Returns { media, linkedin } — linkedin is the LinkedIn platform configuration, or undefined.
export async function prepareMedia({ files, platforms, type, documentTitle, pb, fetchImpl = fetch }) {
  if (!files.length) return { media: [], linkedin: undefined }
  if (!needsLinkedInPdf({ type, platforms, files })) {
    return { media: await uploadNotionFilesToPostBridge(files, { pb, fetchImpl }), linkedin: undefined }
  }

  const images = []
  for (const file of files) images.push(await downloadFile(file, fetchImpl))
  const pdfBytes = await buildCarouselPdf(images)
  const pdfId = await uploadBuffer({ name: 'carousel.pdf', mimeType: 'application/pdf', buffer: pdfBytes }, pb)
  const linkedin = documentTitle ? { document_title: documentTitle } : {}

  if (platforms.every(p => p === 'LinkedIn')) return { media: [pdfId], linkedin }

  const imageIds = []
  for (const img of images) imageIds.push(await uploadBuffer(img, pb))
  return { media: imageIds, linkedin: { media: [pdfId], ...linkedin } }
}
