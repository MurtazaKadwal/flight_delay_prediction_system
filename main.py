
import joblib
import pandas as pd

from datetime import date, time
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, ConfigDict


# =====================================================
# 1. INITIALIZE FASTAPI
# =====================================================

app = FastAPI(
    title="Flight Delay Prediction API",
    description="API for predicting flight delays",
    version="1.0.0"
)


# =====================================================
# 2. LOAD TRAINED ML PIPELINE
# =====================================================

BASE_DIR = Path(__file__).resolve().parent

MODEL_PATH = BASE_DIR / "flight_delay_prediction_pipeline.pkl"

try:
    model = joblib.load(MODEL_PATH)
    print("Model loaded successfully!")

except Exception as exc:
    raise RuntimeError(
        "Unable to load ML model. Check model file "
        "and scikit-learn version compatibility."
    ) from exc


# =====================================================
# 3. CORS MIDDLEWARE
# =====================================================

ALLOWED_ORIGINS = [
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:5501",
    "http://localhost:5501",
    "https://flight-delay-prediction-system-1-5ewj.onrender.com"
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"]
)


# =====================================================
# 4. PYDANTIC INPUT SCHEMA
# =====================================================

class FlightInput(BaseModel):

    model_config = ConfigDict(extra="forbid")

    flight_date: date

    airline: Optional[str] = None

    origin_airport: str = Field(min_length=1)

    destination_airport: str = Field(min_length=1)

    scheduled_departure_time: Optional[time] = None

    departure_hour: Optional[float] = Field(
        default=None, ge=0, le=23
    )

    day_of_week: Optional[int] = Field(
        default=None, ge=0, le=6
    )

    day_of_month: Optional[int] = Field(
        default=None, ge=1, le=31
    )

    month: Optional[int] = Field(
        default=None, ge=1, le=12
    )

    distance_km: Optional[float] = Field(
        default=None, ge=0
    )

    temperature_c: Optional[float] = None

    precipitation_mm: Optional[float] = Field(
        default=None, ge=0
    )

    wind_speed_kmh: Optional[float] = Field(
        default=None, ge=0
    )

    visibility_km: Optional[float] = Field(
        default=None, ge=0
    )

    weather_condition: Optional[str] = None

    airport_congestion_score: Optional[float] = None

    traffic_level: Optional[str] = None


# =====================================================
# 5. FEATURE ENGINEERING
# =====================================================

def departure_bucket(hour):

    if pd.isna(hour):
        return "Unknown"

    if 5 <= hour < 12:
        return "Morning"

    if 12 <= hour < 17:
        return "Afternoon"

    if 17 <= hour < 21:
        return "Evening"

    return "Night"


def month_to_season(month):

    if pd.isna(month):
        return "Unknown"

    month = int(month)

    if month in [12, 1, 2]:
        return "Winter"

    if month in [3, 4, 5]:
        return "Spring"

    if month in [6, 7, 8]:
        return "Summer"

    return "Autumn"


def create_features(flight: FlightInput):

    flight_date = pd.Timestamp(flight.flight_date)

    # Recover departure hour from scheduled time
    departure_hour = flight.departure_hour

    if (
        departure_hour is None
        and flight.scheduled_departure_time is not None
    ):
        departure_hour = (
            flight.scheduled_departure_time.hour
        )

    # Recover missing weekday
    day_of_week = flight.day_of_week

    if day_of_week is None:
        day_of_week = flight_date.dayofweek

    # Recover missing calendar values
    day_of_month = (
        flight.day_of_month
        if flight.day_of_month is not None
        else flight_date.day
    )

    month = (
        flight.month
        if flight.month is not None
        else flight_date.month
    )

    # Route feature
    route = (
        f"{flight.origin_airport}_to_"
        f"{flight.destination_airport}"
    )

    # Weekend feature
    is_weekend = int(day_of_week in [5, 6])

    # Departure period
    departure_period = departure_bucket(
        departure_hour
    )

    # Season
    season = month_to_season(month)

    # Create model input
    input_data = {

        "airline": flight.airline,

        "origin_airport": flight.origin_airport,

        "destination_airport": flight.destination_airport,

        "departure_hour": departure_hour,

        "day_of_week": day_of_week,

        "day_of_month": day_of_month,

        "month": month,

        "distance_km": flight.distance_km,

        "temperature_c": flight.temperature_c,

        "precipitation_mm": flight.precipitation_mm,

        "wind_speed_kmh": flight.wind_speed_kmh,

        "visibility_km": flight.visibility_km,

        "weather_condition": flight.weather_condition,

        "airport_congestion_score":
            flight.airport_congestion_score,

        "traffic_level": flight.traffic_level,

        "route": route,

        "is_weekend": is_weekend,

        "departure_period": departure_period,

        "season": season
    }

    return pd.DataFrame([input_data])


# =====================================================
# 6. HOME ENDPOINT
# =====================================================

@app.get("/")
def home():

    return {
        "message": "Welcome to Flight Delay Prediction API",
        "status": "running",
        "documentation": "/docs"
    }


# =====================================================
# 7. HEALTH CHECK
# =====================================================

@app.get("/health")
def health_check():

    return {
        "status": "healthy",
        "model_loaded": model is not None
    }


# =====================================================
# 8. PREDICTION ENDPOINT
# =====================================================

@app.post("/predict")
def predict_flight(flight: FlightInput):

    try:

        # Feature engineering
        input_df = create_features(flight)

        # Predict class
        prediction = model.predict(input_df)[0]

        # Predict probability
        probabilities = model.predict_proba(input_df)[0]

        classes = list(model.classes_)

        delayed_index = classes.index(1)

        delay_probability = float(
            probabilities[delayed_index]
        )

        # Convert prediction into readable output
        prediction_label = (
            "Delayed"
            if int(prediction) == 1
            else "Not Delayed"
        )

        # Return response
        return {

            "success": True,

            "prediction": int(prediction),

            "prediction_label": prediction_label,

            "delay_probability": round(
                delay_probability, 4
            ),

            "delay_probability_percentage": round(
                delay_probability * 100, 2
            ),

            "flight_details": {

                "airline": flight.airline,

                "origin_airport": flight.origin_airport,

                "destination_airport":
                    flight.destination_airport,

                "route": (
                    f"{flight.origin_airport} → "
                    f"{flight.destination_airport}"
                ),

                "flight_date":
                    flight.flight_date.isoformat(),

                "departure_hour": (
                    None
                    if pd.isna(
                        input_df.iloc[0]["departure_hour"]
                    )
                    else float(
                        input_df.iloc[0]["departure_hour"]
                    )
                )
            }
        }

    except Exception as exc:

        print(f"Prediction error: {exc}")

        raise HTTPException(
            status_code=500,
            detail="Prediction failed. Check backend logs."
        ) from exc


# =====================================================
# 9. START SERVER
# =====================================================
# Run using:
# uvicorn main:app --reload
