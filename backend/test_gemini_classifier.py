import sys
import mimetypes
from pathlib import Path


def main():
    from app.ai.gemini_image_classifier import classify_civic_image

    if len(sys.argv) < 2:
        print("Usage: python test_gemini_classifier.py <image_path>")
        return

    image_path = Path(sys.argv[1])
    if not image_path.exists():
        print(f"Image not found: {image_path}")
        return

    mime_type, _ = mimetypes.guess_type(str(image_path))
    if not mime_type or not mime_type.startswith("image/"):
        print("Unsupported image format.")
        return

    with open(image_path, "rb") as image_file:
        image_bytes = image_file.read()

    print("\nTesting Gemini image classification...\n")
    print("Result:")
    print(classify_civic_image(image_bytes, mime_type))


if __name__ == "__main__":
    main()