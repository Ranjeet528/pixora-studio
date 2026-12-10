import re
import secrets
import uuid

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from auth.security import get_current_user
from ai_background.generator import generate_background, OUTPUT_DIR


router = APIRouter(prefix="/api/backgrounds", tags=["AI Backgrounds"])


@router.post("/generate")
def create_background(current_user: str = Depends(get_current_user)):

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(current_user)):
        raise HTTPException(status_code=401, detail="Invalid user")

    background_id = uuid.uuid4().hex
    seed = secrets.randbelow(2**31)

    user_folder = OUTPUT_DIR / str(current_user)
    output_path = user_folder / f"{background_id}.png"

    try:
        generate_background(seed, output_path)

    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Background generation failed."
        )

    return {
        "message": "AI background generated successfully.",
        "background_id": background_id,
        "seed": seed,
        "image_url": f"/api/backgrounds/{background_id}",
        "width": 512,
        "height": 512
    }


@router.get("/{background_id}")
def get_background(
    background_id: str,
    current_user: str = Depends(get_current_user)
):

    if not re.fullmatch(r"[a-fA-F0-9]{32}", background_id):
        raise HTTPException(status_code=404, detail="Background not found")

    image_path = OUTPUT_DIR / str(current_user) / f"{background_id}.png"

    if not image_path.is_file():
        raise HTTPException(status_code=404, detail="Background not found")

    return FileResponse(
        path=image_path,
        media_type="image/png",
        filename=f"{background_id}.png"
    )


# -----------------------------------------
# AI BACKGROUND + ORIGINAL PRODUCT COMPOSITE
# -----------------------------------------

from io import BytesIO
from typing import Literal

from PIL import Image, ImageFilter, ImageChops, ImageOps, UnidentifiedImageError
from fastapi import Body
from fastapi.responses import Response
from pydantic import BaseModel, Field


class CompositeRequest(BaseModel):
    image_id: str = Field(
        min_length=32,
        max_length=32,
        pattern=r"^[a-fA-F0-9]{32}$"
    )

    mask_id: str = Field(
        min_length=32,
        max_length=32,
        pattern=r"^[a-fA-F0-9]{32}$"
    )

    width: int = Field(ge=100, le=10000, default=1254)
    height: int = Field(ge=100, le=10000, default=1254)

    format: Literal["JPG", "PNG", "WEBP"] = "JPG"

    quality: int = Field(ge=50, le=100, default=90)

    shadow: float = Field(ge=0, le=30, default=1.5)


@router.post("/composite")
def generate_ai_product_composite(
    data: CompositeRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Generate a fresh AI background and composite the
    original product using its approved foreground mask.

    The original uploaded file is never modified.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(status_code=401, detail="Invalid user ID.")

    base_dir = Path(__file__).resolve().parents[1]

    original_folder = (
        base_dir / "uploads" / "originals" / str(user_id)
    )

    original_files = list(
        original_folder.glob(f"{data.image_id}.*")
    )

    if len(original_files) != 1:
        raise HTTPException(
            status_code=404,
            detail="Original image not found."
        )

    mask_path = (
        base_dir
        / "uploads"
        / "masks"
        / str(user_id)
        / f"{data.mask_id}.png"
    )

    if not mask_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    background_id = uuid.uuid4().hex
    seed = secrets.randbelow(2**31)

    user_folder = OUTPUT_DIR / str(user_id)
    background_path = user_folder / f"{background_id}.png"

    try:
        # STEP 1: Generate a new background.
        generate_background(seed, background_path)

        # STEP 2: Read original product and approved mask.
        with Image.open(original_files[0]) as source:
            source.load()
            original = source.convert("RGBA")

        with Image.open(mask_path) as source_mask:
            source_mask.load()
            mask = source_mask.convert("L")

        if original.size != mask.size:
            raise HTTPException(
                status_code=400,
                detail="Mask dimensions do not match original."
            )

        # STEP 3: Combine original transparency and mask.
        alpha = ImageChops.multiply(
            original.getchannel("A"),
            mask
        )

        # Keep original RGB source; do not AI-edit the product.
        product = original.convert("RGB")

        # Fit complete product without cropping or stretching.
        product.thumbnail(
            (data.width, data.height),
            Image.Resampling.LANCZOS
        )

        resized_mask = alpha.resize(
            product.size,
            Image.Resampling.LANCZOS
        )

        # STEP 4: Fit AI background to requested canvas.
        with Image.open(background_path) as source_background:
            source_background.load()
            background = source_background.convert("RGB")

        canvas = ImageOps.fit(
            background,
            (data.width, data.height),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5)
        )

        # STEP 4.1: Lift AI background toward clean studio white.
        # This correction affects only the background, not the product.
        white_background = Image.new(
            "RGB",
            canvas.size,
            (255, 255, 255)
        )

        canvas = Image.blend(
            canvas,
            white_background,
            0.70
        )

        # STEP 5: Center product.
        x = (data.width - product.width) // 2
        y = (data.height - product.height) // 2

        # STEP 6: Add subtle shadow behind product.
        if data.shadow > 0:
            shadow_mask = Image.new(
                "L",
                (data.width, data.height),
                0
            )

            shadow_offset = max(
                3,
                round(data.height * 0.008)
            )

            shadow_mask.paste(
                resized_mask,
                (x, y + shadow_offset)
            )

            shadow_mask = shadow_mask.filter(
                ImageFilter.GaussianBlur(
                    radius=max(
                        3,
                        round(min(data.width, data.height) * 0.008)
                    )
                )
            )

            shadow_mask = shadow_mask.point(
                lambda value: round(
                    value * (data.shadow / 100)
                )
            )

            shadow_layer = Image.new(
                "RGB",
                (data.width, data.height),
                (80, 80, 80)
            )

            canvas.paste(
                shadow_layer,
                (0, 0),
                shadow_mask
            )

        # STEP 7: Composite original product over AI background.
        canvas.paste(
            product,
            (x, y),
            resized_mask
        )

        # STEP 8: Export final image.
        output_format = {
            "JPG": "JPEG",
            "PNG": "PNG",
            "WEBP": "WEBP"
        }[data.format]

        output = BytesIO()

        save_options = {}

        if output_format in ("JPEG", "WEBP"):
            save_options["quality"] = data.quality

        if output_format == "JPEG":
            save_options["optimize"] = True

        if output_format == "PNG":
            save_options["optimize"] = True

        canvas.save(
            output,
            format=output_format,
            **save_options
        )

        extension = data.format.lower()

        media_type = {
            "JPG": "image/jpeg",
            "PNG": "image/png",
            "WEBP": "image/webp"
        }[data.format]

        return Response(
            content=output.getvalue(),
            media_type=media_type,
            headers={
                "Content-Disposition":
                    f'attachment; filename="pixora-ai-product.{extension}"',
                "Cache-Control": "no-store",
                "X-Original-Preserved": "true",
                "X-Background-ID": background_id,
                "X-Background-Seed": str(seed)
            }
        )

    except HTTPException:
        raise

    except (UnidentifiedImageError, OSError) as error:
        print("AI composite image error:", str(error))

        raise HTTPException(
            status_code=400,
            detail="Original image, mask or AI background is invalid."
        )

    except Exception as error:
        print("AI composite error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not generate AI product composite."
        )
