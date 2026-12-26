import logging
import threading
from urllib.parse import urlparse

import certifi
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.database import Database
from pymongo.errors import ConfigurationError, PyMongoError

from backend.config.settings import get_env

logger = logging.getLogger("micstorm.db")


class DatabaseError(Exception):
    def __init__(self, message: str, status_code: int = 503, code: str = "DB_ERROR"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code


_lock = threading.Lock()
_client: MongoClient | None = None
_db: Database | None = None
_cached_uri: str = ""
_indexes_ready: bool = False
_last_status: str = "disconnected"


def _extract_db_name(uri: str, fallback: str = "micstorm2027_platform") -> str:
    env_name = get_env()["mongodb_db_name"]
    if env_name:
        return env_name
    try:
        parsed = urlparse(uri)
        path = (parsed.path or "").strip("/")
        if path:
            return path.split("/")[0]
    except Exception:
        pass
    return fallback


def _uses_tls(uri: str) -> bool:
    lower = uri.lower()
    return (
        lower.startswith("mongodb+srv://")
        or "tls=true" in lower
        or "ssl=true" in lower
    )


def _create_index_if_missing(coll, keys: list[tuple[str, int]], unique: bool = False) -> None:
    """Create index only if an index with the exact same key pattern doesn't already exist."""
    existing = coll.index_information().values()
    target_key = list(keys)
    for info in existing:
        if list(info.get("key", [])) == target_key:
            return
    coll.create_index(keys, unique=unique)


def drop_legacy_transaction_id_index(db: Database) -> list[str]:
    """Safely drop any legacy unique index on registrations.transactionId without deleting documents."""
    dropped: list[str] = []
    reg_coll = db["registrations"]
    for idx_name, info in list(reg_coll.index_information().items()):
        keys = [tuple(item) for item in info.get("key", [])]
        if info.get("unique") and any(field == "transactionId" for field, _ in keys):
            reg_coll.drop_index(idx_name)
            dropped.append(idx_name)
            logger.info("Dropped legacy unique index '%s' on registrations.transactionId.", idx_name)
    return dropped


def _ensure_indexes(db: Database) -> None:
    """Create all unique & lookup indexes idempotently without deleting any existing records."""
    reg_coll = db["registrations"]

    # Safely drop legacy unique index on transactionId so free registrations never collide
    # (does NOT remove or modify any existing registration documents).
    try:
        drop_legacy_transaction_id_index(db)
    except PyMongoError as drop_err:
        logger.warning("Could not drop legacy transactionId unique index: %s", drop_err)

    _create_index_if_missing(reg_coll, [("registrationId", ASCENDING)], unique=True)
    _create_index_if_missing(reg_coll, [("qrTokenHash", ASCENDING)], unique=True)
    _create_index_if_missing(reg_coll, [("teamLeader.email", ASCENDING)])
    _create_index_if_missing(reg_coll, [("teamLeader.mobile", ASCENDING)])
    _create_index_if_missing(reg_coll, [("secondMember.mobile", ASCENDING)])
    _create_index_if_missing(reg_coll, [("createdAt", DESCENDING)])
    _create_index_if_missing(reg_coll, [("domain", ASCENDING), ("registrationStatus", ASCENDING)])
    _create_index_if_missing(reg_coll, [("checkedIn", ASCENDING)])

    _create_index_if_missing(db["admin_users"], [("email", ASCENDING)], unique=True)

    _create_index_if_missing(db["email_notifications"], [("registration", ASCENDING)])
    _create_index_if_missing(db["email_notifications"], [("registrationId", ASCENDING)])
    _create_index_if_missing(db["email_notifications"], [("status", ASCENDING)])
    _create_index_if_missing(db["email_notifications"], [("createdAt", DESCENDING)])

    _create_index_if_missing(db["attendance"], [("registration", ASCENDING)], unique=True)
    _create_index_if_missing(db["attendance"], [("registrationId", ASCENDING)], unique=True)

    _create_index_if_missing(db["settings"], [("key", ASCENDING)], unique=True)
    _create_index_if_missing(db["counters"], [("name", ASCENDING)], unique=True)


def get_db() -> Database:
    """Return a cached, Atlas-safe PyMongo Database instance."""
    global _client, _db, _cached_uri, _indexes_ready, _last_status

    env = get_env()
    uri = env["mongodb_uri"]
    if not uri:
        _last_status = "unconfigured"
        raise DatabaseError(
            "Database connection string (MONGODB_URI) is not configured.",
            status_code=503,
            code="DB_NOT_CONFIGURED",
        )

    if _db is not None and _cached_uri == uri:
        return _db

    with _lock:
        if _db is not None and _cached_uri == uri:
            return _db

        try:
            kwargs: dict = {
                "serverSelectionTimeoutMS": 8000,
                "connectTimeoutMS": 8000,
                "socketTimeoutMS": 20000,
                "maxPoolSize": 10,
                "retryWrites": True,
            }
            if _uses_tls(uri):
                # certifi fixes SSL CERTIFICATE_VERIFY_FAILED with MongoDB Atlas on Windows & serverless Linux
                kwargs["tlsCAFile"] = certifi.where()

            client = MongoClient(uri, **kwargs)
            # Verify live connectivity immediately so Atlas auth/IP/DNS errors surface cleanly
            client.admin.command("ping")

            db_name = _extract_db_name(uri)
            db = client[db_name]

            if not _indexes_ready or _cached_uri != uri:
                try:
                    _ensure_indexes(db)
                    _indexes_ready = True
                except PyMongoError as idx_err:
                    # Log warning without blocking reads if a legacy index name already exists
                    logger.warning("Index verification warning: %s", idx_err)
                    _indexes_ready = True

            _client = client
            _db = db
            _cached_uri = uri
            _last_status = "connected"
            logger.info("Connected to MongoDB database '%s'.", db_name)
            return db

        except ConfigurationError as cfg_err:
            _last_status = "configuration_error"
            logger.error("MongoDB configuration error: %s", cfg_err)
            raise DatabaseError(
                f"Invalid MongoDB Atlas URI configuration: {cfg_err}",
                status_code=503,
                code="DB_CONFIG_ERROR",
            ) from cfg_err
        except PyMongoError as err:
            _last_status = "error"
            _client = None
            _db = None
            logger.error("MongoDB connection failed: %s", err)
            raise DatabaseError(
                "Unable to connect to MongoDB Atlas. Check MONGODB_URI, database user credentials, and Network Access allowlist (0.0.0.0/0 for Vercel).",
                status_code=503,
                code="DB_CONNECTION_FAILED",
            ) from err


def get_db_status() -> tuple[str, bool]:
    env = get_env()
    if not env["mongodb_uri"]:
        return ("unconfigured", False)
    try:
        db = get_db()
        db.client.admin.command("ping")
        return ("connected", True)
    except DatabaseError:
        return (_last_status or "error", False)
    except Exception:
        return ("error", False)


def reset_db_cache() -> None:
    """Close & clear cached client (useful for tests or env reload)."""
    global _client, _db, _cached_uri, _indexes_ready, _last_status
    with _lock:
        if _client is not None:
            try:
                _client.close()
            except Exception:
                pass
        _client = None
        _db = None
        _cached_uri = ""
        _indexes_ready = False
        _last_status = "disconnected"
