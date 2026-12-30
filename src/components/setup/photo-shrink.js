// A phone photo is several megabytes; the server needs a small square. Drawn
// here first, so it sends quickly on a phone signal. A picture this browser
// cannot open goes as it is, and the server judges it.
const SIDE = 1024

export async function shrinkPhoto(file) {
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const crop = Math.min(image.width, image.height)
    const side = Math.min(crop, SIDE)
    const canvas = Object.assign(document.createElement('canvas'), { width: side, height: side })
    canvas.getContext('2d').drawImage(image, (image.width - crop) / 2, (image.height - crop) / 2, crop, crop, 0, 0, side, side)
    return await new Promise((done) => canvas.toBlob((blob) => done(blob || file), 'image/jpeg', 0.88))
  } catch {
    return file
  }
}
