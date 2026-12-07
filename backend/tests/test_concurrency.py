"""Two reviewers approve overlapping requests for the same drone at the same instant: exactly one may win."""
import threading

import pytest
from django.db import connection

from apps.bookings import engine
from apps.bookings.models import Booking, DroneReservation
from apps.core.exceptions import Conflict

from .conftest import booking_payload, client_for, future


def _setup_pair(fleet, officers, same_batteries=False):
    a, b, c, d = officers
    s, e = future(hours=40)
    bats1 = [fleet["batteries"][0].id]
    bats2 = bats1 if same_batteries else [fleet["batteries"][1].id]
    ids = []
    for requester, bats in ((a, bats1), (b, bats2)):
        r = client_for(requester).post("/api/bookings", booking_payload(fleet, s, e, batteries=bats), format="json")
        assert r.status_code == 201, r.content
        ids.append(r.json()["booking"]["id"])
    engine.assign_reviewer(ids[0], c, a)
    engine.assign_reviewer(ids[1], d, a)
    return ids, (c, d)


def _race(ids, reviewers, rounds=1):
    barrier = threading.Barrier(len(ids))
    results = {}

    def run(bid, reviewer):
        try:
            barrier.wait()
            engine.approve(bid, reviewer)
            results[bid] = "approved"
        except Conflict:
            results[bid] = "conflict"
        except Exception as exc:  # pragma: no cover - surfaced in assertion
            results[bid] = f"error: {exc!r}"
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=(bid, rv)) for bid, rv in zip(ids, reviewers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    return results


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("same_batteries", [False, True])
def test_concurrent_approvals_cannot_double_book(fleet, officers, same_batteries):
    ids, reviewers = _setup_pair(fleet, officers, same_batteries)
    results = _race(ids, reviewers)
    assert sorted(results.values()) == ["approved", "conflict"], results
    assert DroneReservation.objects.filter(drone=fleet["drone"], released_at__isnull=True).count() == 1
    statuses = sorted(Booking.objects.filter(pk__in=ids).values_list("status", flat=True))
    assert statuses == ["awaiting_approval", "booked"]


@pytest.mark.django_db(transaction=True)
def test_exclusion_constraint_is_last_line_of_defence(fleet, officers):
    """Even if application checks were bypassed, PostgreSQL refuses overlapping live reservations."""
    from django.db import IntegrityError, transaction
    from psycopg.types.range import TimestamptzRange

    s, e = future(hours=60)
    ids, _ = _setup_pair(fleet, officers)
    b1, b2 = Booking.objects.filter(pk__in=ids)
    DroneReservation.objects.create(booking=b1, drone=fleet["drone"], period=TimestamptzRange(s, e))
    with pytest.raises(IntegrityError):
        with transaction.atomic():
            DroneReservation.objects.create(booking=b2, drone=fleet["drone"], period=TimestamptzRange(s, e))
    # A released reservation no longer blocks.
    DroneReservation.objects.filter(booking=b1).update(released_at=s)
    DroneReservation.objects.create(booking=b2, drone=fleet["drone"], period=TimestamptzRange(s, e))
