import certifi
from auth.routes import router as auth_router
from image_processing.routes import router as image_router
from image_processing.mask_editor.routes import router as mask_router
from ai_background.routes import router as background_router
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pymongo import MongoClient


load_dotenv()

MONGODB_URI = os.getenv("MONGODB_URI")
DATABASE_NAME = os.getenv("DATABASE_NAME", "pixora_studio")

mongo_client = None
database = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global mongo_client, database

    try:
        mongo_client = MongoClient(
    MONGODB_URI,
    serverSelectionTimeoutMS=15000,
    tlsCAFile=certifi.where()
)
        mongo_client.admin.command("ping")
        database = mongo_client[DATABASE_NAME]
        print("MongoDB connected successfully!")
        print(f"Database: {DATABASE_NAME}")
    except Exception as error:
        print("MongoDB connection failed:", error)
        raise

    yield

    if mongo_client:
        mongo_client.close()
        print("MongoDB connection closed.")


app = FastAPI(
    title="Pixora Studio API",
    description="AI Product Photography Backend",
    version="1.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)
app.include_router(image_router)
app.include_router(mask_router)
app.include_router(background_router)


@app.get("/")
def home():
    return {
        "message": "Welcome to Pixora Studio API",
        "status": "Running"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "app": "Pixora Studio"
    }


@app.get("/database-status")
def database_status():
    return {
        "database": DATABASE_NAME,
        "connected": database is not None
    }
