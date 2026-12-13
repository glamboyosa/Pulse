import { LIMITS } from '@/lib/branding-options'

/**
 * Longest side of a stored logo, in pixels. The largest place a logo appears
 * is 14 mm on a printed table tent, about 330 px at 600 dpi, and the feedback
 * page shows it at 56 px.
 */
export const LOGO_MAX_SIDE = 512

/** The size to draw a `width` by `height` image at, so neither side passes LOGO_MAX_SIDE. */
export const logoSize = (width: number, height: number) => {
  const scale = Math.min(1, LOGO_MAX_SIDE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/**
 * Shrinks a logo in the browser before upload, so phone photos and print-size
 * files fit the upload limit and customers download a small image. A file
 * that is already small enough is returned unchanged.
 */
export const shrinkLogo = async (file: File): Promise<Blob> => {
  // Phone photos store their rotation in EXIF; apply it before drawing.
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  })
  try {
    const fits =
      file.size <= LIMITS.logoBytes &&
      Math.max(bitmap.width, bitmap.height) <= LOGO_MAX_SIDE
    if (fits) return file

    const { width, height } = logoSize(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not draw the logo')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)

    // WebP keeps transparency. Browsers that can't encode it, such as
    // Safari, return a PNG instead, which the server also accepts.
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error('Could not save the logo')),
        'image/webp',
        0.9,
      ),
    )
  } finally {
    bitmap.close()
  }
}
