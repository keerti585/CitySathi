import mimetypes
import sys
from pathlib import Path

from app.ai.sightengine_image_detector import detect_ai_generated_image


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python test_sightengine_classifier.py <image_path> [image_path ...]")
        return 1

    failures = 0
    for argument in sys.argv[1:]:
        image_path = Path(argument)
        mime_type, _ = mimetypes.guess_type(str(image_path))

        if not image_path.is_file():
            print(f"{image_path.name}: failed - image file not found")
            failures += 1
            continue
        if not mime_type or not mime_type.startswith("image/"):
            print(f"{image_path.name}: failed - unsupported image MIME type")
            failures += 1
            continue

        try:
            image_bytes = image_path.read_bytes()
        except OSError:
            print(f"{image_path.name}: failed - could not read image")
            failures += 1
            continue

        result = detect_ai_generated_image(image_bytes, mime_type)
        score = result["ai_generated_score"]
        score_text = f"{score:.4f}" if score is not None else "unavailable"
        print(
            f"{image_path.name}: AI-generated score={score_text}, "
            f"classification={result['classification']}"
        )
        if not result["success"]:
            print(f"  Reason: {result['reason']}")
            failures += 1

    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
