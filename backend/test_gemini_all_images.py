import time
import mimetypes
from pathlib import Path

from app.ai.gemini_image_classifier import classify_civic_image


# Folder containing test images
IMAGE_FOLDER = Path("test_images")

# Supported image formats
SUPPORTED_FORMATS = {
    ".jpg", ".jpeg", ".png", ".webp", ".bmp"
}

def main():
    results = []
    image_files = [
        file for file in IMAGE_FOLDER.iterdir()
        if file.is_file() and file.suffix.lower() in SUPPORTED_FORMATS
    ]

    if not image_files:
        print("No images found in test_images folder.")
        return

    print(f"\nFound {len(image_files)} images.")
    print("\nStarting Gemini classification tests...\n")

    for index, image_path in enumerate(image_files, start=1):
        print("=" * 60)
        print(f"Testing {index}/{len(image_files)}: {image_path.name}")

        try:
            mime_type, _ = mimetypes.guess_type(str(image_path))
            if not mime_type:
                print("Could not identify image format.")
                continue

            with open(image_path, "rb") as image_file:
                image_bytes = image_file.read()

            result = classify_civic_image(image_bytes, mime_type)
            if result.get("success"):
                classification = result["classification"]
                reason = result.get("reason", "")
                confidence = result.get("confidence", 0)
                print(f"Classification : {classification}")
                print(f"Confidence     : {confidence}")
                print(f"Reason         : {reason}")
                results.append({
                    "image": image_path.name,
                    "classification": classification,
                    "confidence": confidence,
                    "reason": reason,
                })
            else:
                print(f"ERROR: {result.get('message')}")
                results.append({
                    "image": image_path.name,
                    "classification": "ERROR",
                    "confidence": 0,
                    "reason": result.get("message", ""),
                })
        except Exception as error:
            print(f"Unexpected error: {error}")
            results.append({
                "image": image_path.name,
                "classification": "ERROR",
                "confidence": 0,
                "reason": str(error),
            })

        if index < len(image_files):
            time.sleep(3)

    print("\n\n")
    print("=" * 60)
    print("GEMINI CLASSIFICATION SUMMARY")
    print("=" * 60)
    for result in results:
        print(
            f"{result['image']:25} "
            f"{result['classification']:15} "
            f"{result['confidence']}"
        )

    print("\nTotal images:", len(image_files))
    print("Successful:", sum(r["classification"] != "ERROR" for r in results))
    print("Failed:", sum(r["classification"] == "ERROR" for r in results))


if __name__ == "__main__":
    main()