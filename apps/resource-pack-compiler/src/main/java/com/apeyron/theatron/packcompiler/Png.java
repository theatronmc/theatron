package com.apeyron.theatron.packcompiler;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Iterator;
import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;

/** Images in memory: the size from the header alone, a decode subsampled to fit a bound, and PNG encoding of ARGB pixels. */
final class Png {
    /** An image's width and height in pixels, or the most an image may have. */
    record Size(int width, int height) {
        long pixels() {
            return (long) width * height;
        }

        /** Subsampled by `divisor`, rounded up as subsampling rounds. */
        Size divided(int divisor) {
            return new Size(Math.ceilDiv(width, divisor), Math.ceilDiv(height, divisor));
        }

        boolean within(Size max) {
            return width <= max.width && height <= max.height;
        }
    }

    private Png() {}

    static Size size(byte[] image) throws IOException {
        return read(image, reader -> new Size(reader.getWidth(0), reader.getHeight(0)));
    }

    /** The smallest power of two that subsamples `size` within `max` and `maxPixels`. */
    static int divisor(Size size, Size max, long maxPixels) {
        int divisor = 1;
        while (!size.divided(divisor).within(max) || size.divided(divisor).pixels() > maxPixels) divisor *= 2;
        return divisor;
    }

    static BufferedImage decode(byte[] image) throws IOException {
        return decode(image, 1);
    }

    /** Subsampled by the smallest power of two that fits it within `max`, as the geometry's atlas is. */
    static BufferedImage decodeWithin(byte[] image, Size max) throws IOException {
        return decode(image, divisor(size(image), max, Long.MAX_VALUE));
    }

    /** Every `divisor`-th pixel of every `divisor`-th row (nearest neighbour): its size divided by `divisor`. */
    static BufferedImage decode(byte[] image, int divisor) throws IOException {
        return read(image, reader -> {
            ImageReadParam subsampled = reader.getDefaultReadParam();
            subsampled.setSourceSubsampling(divisor, divisor, 0, 0);
            return reader.read(0, subsampled);
        });
    }

    static byte[] encode(BufferedImage image) throws IOException {
        return encode(image.getWidth(), image.getHeight(), image.getRGB(0, 0, image.getWidth(), image.getHeight(), null, 0, image.getWidth()));
    }

    static byte[] encode(int width, int height, int[] pixels) throws IOException {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0, 0, width, height, pixels, 0, width);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        if (!ImageIO.write(image, "png", bytes)) throw new IOException("no PNG writer");
        return bytes.toByteArray();
    }

    private interface Reading<T> {
        T from(ImageReader reader) throws IOException;
    }

    /** As `ImageIO.read` does: the first reader for the bytes, forward only, metadata ignored. */
    private static <T> T read(byte[] image, Reading<T> reading) throws IOException {
        try (ImageInputStream input = ImageIO.createImageInputStream(new ByteArrayInputStream(image))) {
            Iterator<ImageReader> readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw new IOException("not a readable image");
            ImageReader reader = readers.next();
            try {
                reader.setInput(input, true, true);
                return reading.from(reader);
            } finally {
                reader.dispose();
            }
        }
    }
}
