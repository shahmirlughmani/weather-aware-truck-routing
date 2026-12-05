"""Vercel entry point: serves the Django API as one serverless function.

vercel.json sends every /api/* request here. The Django project lives in
backend/, so that directory goes on the import path before Django is loaded.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from config.wsgi import app  # noqa: E402,F401  (Vercel serves the WSGI callable named `app`)
