"""Shared fixtures. Tests run against PostgreSQL (exclusion constraints and advisory locks are Postgres features)."""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Officer
from apps.assets.models import Battery, BatteryProfile, Drone, DroneBatteryCompatibility, DroneCategory


@pytest.fixture(scope="session")
def django_db_setup(django_db_setup, django_db_blocker):
    with django_db_blocker.unblock():
        call_command("createcachetable", verbosity=0)


@pytest.fixture(autouse=True)
def _clear_cache(db):
    cache.clear()
    yield
    cache.clear()


_seq = {"n": 0}


def make_officer(name="Officer", mobile=None, **kw):
    _seq["n"] += 1
    n = _seq["n"]
    fields = dict(officer_id=f"T-{n:04d}", status=Officer.STATUS_ACTIVE, mobile_verified_at=timezone.now())
    fields.update(kw)
    return Officer.objects.create_officer(mobile or f"+9197000{n:05d}", f"{name} {n}", **fields)


def client_for(officer):
    c = APIClient()
    c.force_login(officer)
    return c


@pytest.fixture
def officers(db):
    return [make_officer(n) for n in ("Alpha", "Bravo", "Charlie", "Delta")]


@pytest.fixture
def fleet(db, officers):
    """One multirotor drone, one compatible profile with 3 batteries, one incompatible battery."""
    me = officers[0]
    cat = DroneCategory.objects.create(name="Multirotor")
    prof = BatteryProfile.objects.create(name="Test 6S 10Ah", manufacturer="TestCo", model="T6S", chemistry="lipo", cell_configuration="6S1P",
                                         cells_in_series=6, nominal_voltage=Decimal("22.2"), max_charge_voltage=Decimal("25.2"),
                                         rated_capacity_mah=10000, created_by=me)
    other = BatteryProfile.objects.create(name="Test 4S 5Ah", manufacturer="TestCo", model="T4S", chemistry="lipo", cell_configuration="4S1P",
                                          cells_in_series=4, nominal_voltage=Decimal("14.8"), max_charge_voltage=Decimal("16.8"),
                                          rated_capacity_mah=5000, created_by=me)
    drone = Drone.objects.create(drone_id="TD1", name="Test drone", category=cat, registered_by=me)
    drone2 = Drone.objects.create(drone_id="TD2", name="Second drone", category=cat, registered_by=me)
    for d in (drone, drone2):
        DroneBatteryCompatibility.objects.create(drone=d, battery_profile=prof, batteries_per_flight=2)
    bats = [Battery.objects.create(battery_id=f"TB{i}", profile=prof, registered_by=me) for i in range(1, 4)]
    wrong = Battery.objects.create(battery_id="TX1", profile=other, registered_by=me)
    return {"drone": drone, "drone2": drone2, "profile": prof, "batteries": bats, "incompatible": wrong, "category": cat}


def future(hours=24, length=2):
    s = (timezone.now() + timedelta(hours=hours)).replace(microsecond=0)
    return s, s + timedelta(hours=length)


def booking_payload(fleet, start, end, batteries=None, **kw):
    d = {"drone": fleet["drone"].id, "batteries": batteries or [b.id for b in fleet["batteries"][:2]],
         "start_at": start.isoformat(), "end_at": end.isoformat(), "purpose_category": "Training"}
    d.update(kw)
    return d
