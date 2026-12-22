"""Environment configuration. Secrets exist only here, on the server."""
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(ROOT / "backend" / ".env", ".env"), extra="ignore", env_ignore_empty=True)

    environment: str = "development"
    log_level: str = "INFO"
    app_secret: SecretStr | None = None            # signs session tokens and short-lived media links
    allowed_origins: str = "http://localhost:3000"

    database_url: SecretStr | None = None

    storage_dir: Path = ROOT / "storage"
    max_image_mb: int = 15
    max_video_mb: int = 80
    max_images_per_scan: int = 10

    models_dir: Path = ROOT / "models"
    taxonomy_path: Path = ROOT / "taxonomy" / "canonical_taxonomy.json"
    knowledge_path: Path = ROOT / "knowledge" / "diseases.json"
    inference_device: str = "cpu"
    # The affected-area model works on photos scaled to this long side, in tiles that overlap by this share.
    # Built with 1024 and 0.25. 640 and 0 take a third of the time: lesion IoU 0.742 -> 0.722, affected-% error 3.2 -> 3.5 points on 24 PlantSeg test photos (21 Dec 2026).
    segmentation_work_side: int = Field(640, ge=256, le=2048)
    segmentation_tile_overlap: float = Field(0.0, ge=0, lt=0.9)
    allow_smoke_models: bool = False               # test environments only

    weather_base_url: str = "https://api.open-meteo.com/v1"
    weather_archive_url: str = "https://archive-api.open-meteo.com/v1"
    weather_api_key: SecretStr | None = None       # Open-Meteo customer key; the free tier is for non-commercial use
    geocoding_url: str = "https://geocoding-api.open-meteo.com/v1"

    # Sentinel-2 L2A images: the Earth Search catalogue of the free archive on AWS. No account or key.
    stac_url: str = "https://earth-search.aws.element84.com/v1/search"
    satellite_history_days: int = Field(365, ge=30, le=1100)

    data_gov_in_api_key: SecretStr | None = None
    data_gov_in_resource: str = "9ef84268-d588-465a-a308-a864a43d0070"

    # The chat helper's language model, run by Ollama on this server (https://ollama.com). Empty CHAT_MODEL switches the AI part off;
    # questions about diseases of the knowledge base are still answered. In docker compose use http://host.docker.internal:11434.
    chat_ai_url: str = "http://127.0.0.1:11434"
    chat_model: str | None = "gemma3:4b"
    chat_max_tokens: int = Field(180, ge=50, le=2000)
    chat_timeout_seconds: float = 180

    # Weather and disease alerts in the notification bell: hours between checks of every farm. 0 switches them off.
    alert_check_hours: float = Field(3, ge=0, le=48)

    # Sign-up needs an Aadhaar check against the demo list in backend/demo_data (no link to UIDAI).
    aadhaar_required: bool = True
    aadhaar_demo_csv: Path = ROOT / "backend" / "demo_data" / "demo_aadhaar.csv"

    run_worker: bool = True                      # false when a separate `python -m app.worker` runs
    rate_limit_per_minute: int = 120

    @field_validator("models_dir", "storage_dir", "taxonomy_path", "knowledge_path", "aadhaar_demo_csv")
    @classmethod
    def _absolute(cls, v: Path) -> Path:
        return v if v.is_absolute() else (ROOT / v).resolve()

    @property
    def origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
