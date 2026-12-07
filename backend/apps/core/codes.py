import zlib

from django.db import connection
from django.utils import timezone


def next_code(model, field, prefix, width=3, dated=True):
    """Human-readable sequential code like FLT-20261207-004. Must run inside transaction.atomic()."""
    if dated:
        prefix = f"{prefix}-{timezone.localdate():%Y%m%d}"
    with connection.cursor() as c:
        c.execute("SELECT pg_advisory_xact_lock(%s)", [zlib.crc32(prefix.encode()) & 0x7FFFFFFF])
    n = model.objects.filter(**{f"{field}__startswith": prefix + "-"}).count() + 1
    while model.objects.filter(**{field: f"{prefix}-{n:0{width}d}"}).exists():
        n += 1
    return f"{prefix}-{n:0{width}d}"
