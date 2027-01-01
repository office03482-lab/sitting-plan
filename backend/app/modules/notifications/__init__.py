"""Centralized Notifications module (in-app inbox + browser Web Push).

Public entry points:
- ``router.router``  – FastAPI router, prefix ``/api/notifications`` (mount in main.py after approval)
- ``service``        – campaign lifecycle, inbox, preferences, push subscriptions, templates, scheduler
- ``events``         – idempotent event ingestion for other modules
- ``worker``         – CLI: ``python -m app.modules.notifications.worker``
"""
