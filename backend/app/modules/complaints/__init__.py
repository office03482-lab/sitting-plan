"""Centralized Complaint & Suggestion Management module.

Public entry points:
- ``router.router``  – FastAPI router, prefix ``/api/complaints`` (mount in main.py after approval)
- ``service``        – submission, conversation, assignment, status workflow, permissions
- ``rules``          – pure validation and transition rules
- ``authz``          – admin/staff authorization helpers
- ``repository``     – dedicated ``public.complaint_*`` data access
"""
