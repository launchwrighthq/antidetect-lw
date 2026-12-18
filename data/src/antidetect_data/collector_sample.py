"""Collector sample record (spec section 2.3, A8).

One row of the collector_samples table. It holds a device class, a collection
date and the full read surface as JSON. It carries no personal data: the
collector strips every field outside the fingerprint surface before it stores a
sample.
"""

from pydantic import BaseModel


class CollectorSampleRecord(BaseModel):
    """One row of the collector_samples table."""

    id: str
    device_class: str
    collected_at: str
    surface_json: str
