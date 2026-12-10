
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, EmailStr, Field

from auth.utils import hash_password, verify_password
from auth.security import create_access_token, get_current_user

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


# =========================
# REQUEST MODELS
# =========================

class SignupRequest(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


# =========================
# SIGNUP API
# =========================

@router.post("/signup")
def signup(data: SignupRequest):
    from main import database

    if database is None:
        raise HTTPException(
            status_code=503,
            detail="Database unavailable"
        )

    email = str(data.email).strip().lower()

    existing_user = database.users.find_one({
        "email": email
    })

    if existing_user:
        raise HTTPException(
            status_code=409,
            detail="Email already registered"
        )

    user = {
        "name": data.name.strip(),
        "email": email,
        "password": hash_password(data.password),
        "createdAt": datetime.now(timezone.utc)
    }

    result = database.users.insert_one(user)

    return {
        "message": "Account created successfully",
        "user": {
            "id": str(result.inserted_id),
            "name": user["name"],
            "email": user["email"]
        }
    }


# =========================
# LOGIN API
# =========================

@router.post("/login")
def login(data: LoginRequest):
    from main import database

    if database is None:
        raise HTTPException(
            status_code=503,
            detail="Database unavailable"
        )

    email = str(data.email).strip().lower()

    user = database.users.find_one({
        "email": email
    })

    if not user or not verify_password(
        data.password,
        user["password"]
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    access_token = create_access_token(
        str(user["_id"])
    )

    return {
        "message": "Login successful",
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "id": str(user["_id"]),
            "name": user["name"],
            "email": user["email"]
        }
    }


# =========================
# GET CURRENT USER PROFILE
# =========================

@router.get("/me")
def get_my_profile(
    user_id: str = Depends(get_current_user)
):
    from main import database

    if database is None:
        raise HTTPException(
            status_code=503,
            detail="Database unavailable"
        )

    try:
        user = database.users.find_one({
            "_id": ObjectId(user_id)
        })

    except Exception:
        raise HTTPException(
            status_code=401,
            detail="Invalid user token"
        )

    if not user:
        raise HTTPException(
            status_code=404,
            detail="User not found"
        )

    return {
        "user": {
            "id": str(user["_id"]),
            "name": user["name"],
            "email": user["email"]
        }
    }
