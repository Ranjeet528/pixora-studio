
import re
import zipfile
import hashlib
import random
from datetime import datetime, timezone
from PIL import Image, ImageFilter, ImageChops
from io import BytesIO
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from PIL import UnidentifiedImageError
from pymongo.errors import DuplicateKeyError

from auth.security import get_current_user
from image_processing.birefnet import generate_birefnet_mask
from image_processing.mask_editor.utils import (
    get_user_mask_folder,
    save_mask,
    apply_brush_stroke
)


router = APIRouter(
    prefix="/api/masks",
    tags=["Manual Mask Editor"]
)


# -----------------------------------------
# REQUEST MODELS
# -----------------------------------------

class MaskCreateRequest(BaseModel):
    image_id: str = Field(
        min_length=32,
        max_length=32,
        pattern=r"^[a-fA-F0-9]{32}$"
    )

    width: int = Field(gt=0, le=10000)
    height: int = Field(gt=0, le=10000)


class BrushStrokeRequest(BaseModel):
    mask_id: str = Field(
        min_length=32,
        max_length=32,
        pattern=r"^[a-fA-F0-9]{32}$"
    )

    points: list[tuple[int, int]] = Field(
        min_length=1,
        max_length=5000
    )

    brush_size: int = Field(
        gt=0,
        le=200
    )

    action: Literal["restore", "remove"]


# -----------------------------------------
# CREATE EMPTY MASK
# -----------------------------------------

@router.post("/create")
async def create_empty_mask(
    data: MaskCreateRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Create a separate grayscale mask.

    White (255) = Keep product.
    Black (0) = Remove background.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    original_folder = (
        Path(__file__).resolve().parents[2]
        / "uploads"
        / "originals"
        / str(user_id)
    )

    original_files = list(
        original_folder.glob(f"{data.image_id}.*")
    )

    if len(original_files) != 1:
        raise HTTPException(
            status_code=404,
            detail="Original image not found."
        )

    try:
        with Image.open(original_files[0]) as original:
            actual_width, actual_height = original.size

        if (
            data.width != actual_width
            or data.height != actual_height
        ):
            raise HTTPException(
                status_code=400,
                detail="Image dimensions do not match original."
            )

        mask = Image.new(
            "L",
            (actual_width, actual_height),
            255
        )

        mask_id = save_mask(mask, user_id)

        return {
            "message": "Empty mask created successfully.",
            "image_id": data.image_id,
            "mask_id": mask_id,
            "width": actual_width,
            "height": actual_height,
            "mask_type": "grayscale",
            "original_modified": False
        }

    except HTTPException:
        raise

    except Exception as error:
        print("Mask creation error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not create mask."
        )


# -----------------------------------------
# RESTORE / REMOVE BRUSH
# -----------------------------------------

@router.post("/brush")
async def edit_mask_with_brush(
    data: BrushStrokeRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Apply a brush stroke to the user's mask.

    restore = White (255), preserve product.
    remove = Black (0), remove background.

    Original image is never modified.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    mask_folder = get_user_mask_folder(user_id)
    mask_path = mask_folder / f"{data.mask_id}.png"

    if not mask_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    try:
        width, height = apply_brush_stroke(
            mask_path=mask_path,
            points=data.points,
            brush_size=data.brush_size,
            action=data.action
        )

        return {
            "message": "Brush stroke applied successfully.",
            "mask_id": data.mask_id,
            "action": data.action,
            "brush_size": data.brush_size,
            "width": width,
            "height": height,
            "original_modified": False
        }

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    except (UnidentifiedImageError, OSError):
        raise HTTPException(
            status_code=400,
            detail="Mask file is invalid or corrupted."
        )

    except Exception as error:
        print("Brush editing error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not apply brush stroke."
        )


# -----------------------------------------
# AUTOMATIC AI MASK GENERATION - BirefNet
# -----------------------------------------

@router.post("/auto")
async def create_ai_mask(
    data: MaskCreateRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Generate an automatic foreground mask using BiRefNet.

    White (255) = Preserve product.
    Black (0) = Remove background.

    Original image is never modified.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    original_folder = (
        Path(__file__).resolve().parents[2]
        / "uploads"
        / "originals"
        / str(user_id)
    )

    original_files = list(
        original_folder.glob(f"{data.image_id}.*")
    )

    if len(original_files) != 1:
        raise HTTPException(
            status_code=404,
            detail="Original image not found."
        )

    try:
        original_path = original_files[0]

        # Read original without modifying it.
        original_bytes = original_path.read_bytes()

        with Image.open(BytesIO(original_bytes)) as original:
            actual_width, actual_height = original.size

        if (
            data.width != actual_width
            or data.height != actual_height
        ):
            raise HTTPException(
                status_code=400,
                detail="Image dimensions do not match original."
            )

        # Generate mask using BiRefNet.
        mask = generate_birefnet_mask(original_bytes)

        if mask.size != (actual_width, actual_height):
            raise ValueError(
                "BiRefNet mask dimensions do not match original."
            )

        # Save mask separately from original.
        mask_id = save_mask(mask, user_id)

        return {
            "message": "AI mask generated successfully.",
            "image_id": data.image_id,
            "mask_id": mask_id,
            "width": actual_width,
            "height": actual_height,
            "mask_type": "grayscale",
            "generation_method": "BiRefNet",
            "original_modified": False
        }

    except HTTPException:
        raise

    except Exception as error:
        print("BiRefNet mask generation error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not generate AI mask."
        )


# -----------------------------------------
# GET MASK
# -----------------------------------------

@router.get("/{mask_id}")
async def get_mask(
    mask_id: str,
    user_id: str = Depends(get_current_user)
):
    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    if not re.fullmatch(r"[a-fA-F0-9]{32}", mask_id):
        raise HTTPException(
            status_code=400,
            detail="Invalid mask ID."
        )

    mask_folder = get_user_mask_folder(str(user_id))
    mask_path = mask_folder / f"{mask_id}.png"

    if not mask_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    return FileResponse(
        path=mask_path,
        media_type="image/png",
        filename=f"{mask_id}.png"
    )



# -----------------------------------------
# GENERATE WHITE BACKGROUND PREVIEW
# -----------------------------------------

class MaskPreviewRequest(BaseModel):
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


@router.post("/preview")
async def generate_white_background_preview(
    data: MaskPreviewRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Combine the original product image with its mask.

    White mask = preserve product.
    Black mask = replace background with pure white.

    Original image is never modified.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    base_dir = Path(__file__).resolve().parents[2]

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
        get_user_mask_folder(str(user_id))
        / f"{data.mask_id}.png"
    )

    if not mask_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    try:
        # Open original image without changing its saved file.
        with Image.open(original_files[0]) as source:
            source.load()
            original = source.convert("RGBA")

        # Open the user's mask.
        with Image.open(mask_path) as source_mask:
            source_mask.load()
            mask = source_mask.convert("L")

        if original.size != mask.size:
            raise HTTPException(
                status_code=400,
                detail="Mask dimensions do not match original image."
            )

        # Handle transparent source images safely.
        white_background = Image.new(
            "RGB",
            original.size,
            (255, 255, 255)
        )

        original_rgb = Image.new(
            "RGB",
            original.size,
            (255, 255, 255)
        )

        original_rgb.paste(
            original,
            (0, 0),
            original.getchannel("A")
        )

        # Keep product pixels according to the grayscale mask.
        # Black background pixels become pure white.
        final_image = Image.composite(
            original_rgb,
            white_background,
            mask
        )

        # Return PNG preview without modifying the original.
        output = BytesIO()

        final_image.save(
            output,
            format="PNG",
            optimize=True
        )

        return Response(
            content=output.getvalue(),
            media_type="image/png",
            headers={
                "Content-Disposition": 'inline; filename="pixora-preview.png"',
                "Cache-Control": "no-store"
            }
        )

    except HTTPException:
        raise

    except (UnidentifiedImageError, OSError) as error:
        print("Preview image error:", str(error))

        raise HTTPException(
            status_code=400,
            detail="Original image or mask is invalid."
        )

    except Exception as error:
        print("Preview generation error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not generate white background preview."
        )
    
# -----------------------------------------
# FINAL IMAGE EXPORT
# -----------------------------------------

class ImageExportRequest(BaseModel):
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

    width: int = Field(ge=100, le=10000)
    height: int = Field(ge=100, le=10000)

    format: Literal["JPG", "PNG", "WEBP"] = "JPG"

    quality: int = Field(ge=50, le=100, default=90)

    shadow: float = Field(ge=0, le=30, default=5)

    count: int = Field(ge=1, le=100, default=1)


@router.post("/export")
async def export_product_images(
    data: ImageExportRequest,
    user_id: str = Depends(get_current_user)
):
    """
    Export product image using the approved mask.

    Original image is never modified.
    No cropping is performed.
    """

    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    base_dir = Path(__file__).resolve().parents[2]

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
        get_user_mask_folder(str(user_id))
        / f"{data.mask_id}.png"
    )

    if not mask_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Mask not found."
        )

    try:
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

     
               # Combine source transparency with the approved mask.
        # Original product RGB pixels remain unchanged.
        alpha = ImageChops.multiply(
            original.getchannel("A"),
            mask
        )

        # Keep original RGB pixels untouched.
        product = original.convert("RGB")

        # Fit the complete product inside the output canvas.
        # Never crop or stretch the product.
        product.thumbnail(
            (data.width, data.height),
            Image.Resampling.LANCZOS
        )

        # Resize mask using the same output dimensions.
        resized_mask = alpha.resize(
            product.size,
            Image.Resampling.LANCZOS
        )

        # Create pure white background.
        canvas = Image.new(
            "RGB",
            (data.width, data.height),
            (255, 255, 255)
        )

        # Center product without cropping.
        x = (data.width - product.width) // 2
        y = (data.height - product.height) // 2
        # Optional subtle shadow behind the product.
               # Optional realistic shadow behind the product.
        if data.shadow > 0:

            # Create a full-size shadow mask.
            shadow_mask = Image.new(
                "L",
                (data.width, data.height),
                0
            )

            # Move the product silhouette slightly downward.
            shadow_offset = max(
                3,
                round(data.height * 0.008)
            )

            shadow_mask.paste(
                resized_mask,
                (x, y + shadow_offset)
            )

            # Blur the shadow outside the product edges.
            shadow_mask = shadow_mask.filter(
                ImageFilter.GaussianBlur(
                    radius=max(
                        3,
                        round(min(data.width, data.height) * 0.008)
                    )
                )
            )

            # Apply visible but controlled opacity.
           

            shadow_mask = shadow_mask.point(
    lambda value: round(value * (data.shadow / 100))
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

        # Place original product pixels above the shadow.
        canvas.paste(
            product,
            (x, y),
            resized_mask
        )

        # Create requested output format.
        output_format = {
            "JPG": "JPEG",
            "PNG": "PNG",
            "WEBP": "WEBP"
        }[data.format]

        def make_image_bytes():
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

            return output.getvalue()

        extension = data.format.lower()

        # Single image: return directly.
        if data.count == 1:
            image_bytes = make_image_bytes()

            media_type = {
                "JPG": "image/jpeg",
                "PNG": "image/png",
                "WEBP": "image/webp"
            }[data.format]

            return Response(
                content=image_bytes,
                media_type=media_type,
                headers={
                    "Content-Disposition":
                        f'attachment; filename="pixora-product.{extension}"',
                    "Cache-Control": "no-store",
                    "X-Original-Preserved": "true"
                }
            )

        # Multiple identical exports: package into ZIP.
        zip_output = BytesIO()

        with zipfile.ZipFile(
            zip_output,
            mode="w",
            compression=zipfile.ZIP_STORED
        ) as archive:

            image_bytes = make_image_bytes()

            for index in range(1, data.count + 1):
                archive.writestr(
                    f"pixora-product-{index:03d}.{extension}",
                    image_bytes
                )

        return Response(
            content=zip_output.getvalue(),
            media_type="application/zip",
            headers={
                "Content-Disposition":
                    'attachment; filename="pixora-products.zip"',
                "Cache-Control": "no-store",
                "X-Original-Preserved": "true"
            }
        )

    except HTTPException:
        raise

    except (UnidentifiedImageError, OSError) as error:
        print("Export image error:", str(error))

        raise HTTPException(
            status_code=400,
            detail="Original image or mask is invalid."
        )

    except Exception as error:
        print("Image export error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not export product image."
        )

