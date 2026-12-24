import os
import json

from dotenv import load_dotenv
from google import genai
from google.genai import types


# Load environment variables
load_dotenv()

API_KEY = os.getenv("GEMINI_API_KEY")
client = genai.Client(api_key=API_KEY) if API_KEY else None

MODEL_NAME = "gemini-3.5-flash-lite"

def classify_civic_image(image_bytes: bytes, mime_type: str):
    """
    Classifies an uploaded image as civic, non_civic or uncertain.
    """
    if client is None:
        return {
            "success": False,
            "message": "Gemini image classification is unavailable.",
        }

    prompt = """
    You are an image classification system for CitySathi,
    a smart city complaint management application.

    Examine the uploaded image carefully.

    A CIVIC image must show a visible public infrastructure
    problem that citizens can report.

    Examples of civic issues:
    - Potholes and damaged roads
    - Overflowing garbage bins and illegal dumping
    - Water leakage and waterlogging
    - Broken or damaged streetlights

    NON-CIVIC examples:
    - Animals and pets
    - Food
    - Selfies and portraits
    - Religious images
    - Vehicles without a visible civic issue
    - Nature and landscapes
    - Random objects
    - Memes and unrelated screenshots

    Rules:
    1. Do not assume an image is civic just because it shows
       a road, building or public place.
    2. A visible civic problem must be present.
    3. If the image is unclear or insufficient to decide,
       classify it as uncertain.
    4. Never invent a civic issue that is not visible.

    Return only JSON with these fields:

    {
        "classification": "civic / non_civic / uncertain",
        "reason": "Short explanation",
        "confidence": 0.0
    }
    """

    try:
        response = client.models.generate_content(
            model=MODEL_NAME,
            contents=[
                types.Part.from_text(text=prompt),
                types.Part.from_bytes(
                    data=image_bytes,
                    mime_type=mime_type
                )
            ],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0
            )
        )

        result = json.loads(response.text)

        classification = result.get("classification")

        if classification not in ["civic", "non_civic", "uncertain"]:
            return {
                "success": False,
                "message": "Invalid classification returned by Gemini"
            }

        return {
            "success": True,
            "classification": classification,
            "reason": result.get("reason", ""),
            "confidence": result.get("confidence", 0.0)
        }

    except Exception:
        return {
            "success": False,
            "message": "Gemini image classification failed.",
        }