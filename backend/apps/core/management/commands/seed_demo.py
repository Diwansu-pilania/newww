"""Populate a DEMONSTRATION database.

Demo data must never mix with operational records, so this command only runs when the configured
database name contains "demo" (e.g. POSTGRES_DB=droneportal_demo) and the database has no officers yet,
unless --force is given. Battery profile values below are illustrative placeholders, clearly labelled;
real deployments must enter the manufacturer's datasheet values.
"""
import random
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.accounts.models import Officer
from apps.assets.models import Battery, BatteryProfile, Charger, Drone, DroneBatteryCompatibility, DroneCategory
from apps.bookings import engine
from apps.operations.models import (
    BatteryCycleReading, BatteryHealthMeasurement, ChargingSession, DroneIssue, Flight, FlightBattery, FlightCrew, Inspection, MaintenanceRecord,
)

OFFICERS = [
    ("OFF-0001", "Anita Sharma", "Deputy Commandant", "+919800000001", "Aviation Wing"),
    ("OFF-0002", "Rahul Verma", "Assistant Commandant", "+919800000002", "Aviation Wing"),
    ("OFF-0003", "Priya Nair", "Inspector", "+919800000003", "Technical Cell"),
    ("OFF-0004", "Vikram Singh", "Sub-Inspector", "+919800000004", "Operations"),
    ("OFF-0005", "Fatima Khan", "Sub-Inspector", "+919800000005", "Operations"),
    ("OFF-0006", "Arjun Mehta", "Head Constable", "+919800000006", "Technical Cell"),
]


class Command(BaseCommand):
    help = "Seed demonstration data into a separate *_demo database."

    def add_arguments(self, parser):
        parser.add_argument("--force", action="store_true", help="Allow seeding a database whose name lacks 'demo' or that already has officers")
        parser.add_argument("--seed", type=int, default=7)

    def handle(self, *args, **o):
        db = settings.DATABASES["default"]["NAME"]
        if not o["force"]:
            if "demo" not in db.lower():
                raise CommandError(f"Refusing to seed demo data into '{db}'. Use a separate database whose name contains 'demo' (POSTGRES_DB=droneportal_demo).")
            if Officer.objects.exists():
                raise CommandError("This database already has officers. Use a fresh demo database.")
        random.seed(o["seed"])
        with transaction.atomic():
            self.seed()
        self.stdout.write(self.style.SUCCESS(f"Demo data created in '{db}'. Sign in with any demo mobile, e.g. +91 98000 00001."))

    def seed(self):
        now = timezone.now()
        officers = []
        for oid, name, desig, mobile, dept in OFFICERS:
            o = Officer.objects.create_officer(mobile=mobile, full_name=name, officer_id=oid, designation=desig, department=dept,
                                               status=Officer.STATUS_ACTIVE, mobile_verified_at=now)
            officers.append(o)
        a = officers[0]
        cats = {n: DroneCategory.objects.create(name=n, sort_order=i) for i, n in enumerate(["Multirotor", "Fixed-wing", "Hybrid VTOL", "Other"])}

        demo_note = "DEMO VALUES – replace with the manufacturer's datasheet before operational use."
        p6s = BatteryProfile.objects.create(name="Demo 6S 16000 mAh LiPo", manufacturer="Example Power", model="EP-6S16", chemistry="LiPo", cell_configuration="6S1P",
                                            cells_in_series=6, nominal_voltage=Decimal("22.2"), max_charge_voltage=Decimal("25.2"), min_voltage=Decimal("19.8"),
                                            rated_capacity_mah=16000, recommended_charge_current_a=Decimal("16"), recommended_charge_voltage=Decimal("25.2"),
                                            charge_temp_min_c=Decimal("5"), charge_temp_max_c=Decimal("40"), discharge_temp_min_c=Decimal("-10"), discharge_temp_max_c=Decimal("60"),
                                            rated_cycle_life=300, rated_cycle_life_condition="to 80% capacity at 1C (demo)", notes=demo_note, created_by=a)
        psmart = BatteryProfile.objects.create(name="Demo Smart 4S 5000 mAh", manufacturer="Example Aero", model="SB-4S5", chemistry="Smart", cell_configuration="4S1P",
                                               cells_in_series=4, nominal_voltage=Decimal("15.4"), max_charge_voltage=Decimal("17.6"), min_voltage=Decimal("12.0"),
                                               rated_capacity_mah=5000, recommended_charge_current_a=Decimal("5"), recommended_charge_voltage=Decimal("17.6"),
                                               charge_temp_min_c=Decimal("5"), charge_temp_max_c=Decimal("40"), rated_cycle_life=400, notes=demo_note, created_by=a)
        pfw = BatteryProfile.objects.create(name="Demo 4S 10000 mAh Li-ion", manufacturer="Example Cells", model="EC-4S10", chemistry="Li-ion", cell_configuration="4S2P",
                                            cells_in_series=4, nominal_voltage=Decimal("14.4"), max_charge_voltage=Decimal("16.8"), min_voltage=Decimal("10.0"),
                                            rated_capacity_mah=10000, recommended_charge_current_a=Decimal("5"), recommended_charge_voltage=Decimal("16.8"),
                                            charge_temp_min_c=Decimal("0"), charge_temp_max_c=Decimal("45"), rated_cycle_life=500, notes=demo_note, created_by=a)

        spec_mr = {"Max take-off weight": "9.5 kg", "Endurance (rated)": "38 min", "Payload": "EO/IR gimbal", "Wheelbase": "895 mm"}
        drones = [
            Drone.objects.create(drone_id="D01", name="Garuda-1", category=cats["Multirotor"], manufacturer="Example UAS", model="Hexa-X6", serial_number="DEMO-HX6-0001",
                                 registered_by=a, specifications=spec_mr, initial_condition="serviceable", next_inspection_due=timezone.localdate() + timedelta(days=20)),
            Drone.objects.create(drone_id="D02", name="Garuda-2", category=cats["Multirotor"], manufacturer="Example UAS", model="Hexa-X6", serial_number="DEMO-HX6-0002",
                                 registered_by=a, specifications=spec_mr, initial_condition="serviceable", next_inspection_due=timezone.localdate() + timedelta(days=35)),
            Drone.objects.create(drone_id="D03", name="Scout-Mini", category=cats["Multirotor"], manufacturer="Example Aero", model="Quad-S4", serial_number="DEMO-QS4-0101",
                                 registered_by=officers[1], specifications={"Max take-off weight": "1.4 kg", "Endurance (rated)": "42 min"}, initial_condition="serviceable"),
            Drone.objects.create(drone_id="D04", name="Albatross", category=cats["Fixed-wing"], manufacturer="Example Wings", model="FW-2400", serial_number="DEMO-FW-2401",
                                 registered_by=officers[1], specifications={"Wingspan": "2.4 m", "Endurance (rated)": "90 min", "Launch": "Hand/catapult"}, initial_condition="serviceable"),
            Drone.objects.create(drone_id="D05", name="Kestrel VTOL", category=cats["Hybrid VTOL"], manufacturer="Example Wings", model="VT-30", serial_number="DEMO-VT-3001",
                                 registered_by=officers[2], specifications={"Wingspan": "3.0 m", "Endurance (rated)": "120 min"}, initial_condition="serviceable",
                                 next_inspection_due=timezone.localdate() - timedelta(days=2)),
            Drone.objects.create(drone_id="D06", name="Garuda-3", category=cats["Multirotor"], manufacturer="Example UAS", model="Hexa-X6", serial_number="DEMO-HX6-0003",
                                 registered_by=a, specifications=spec_mr, initial_condition="serviceable", status="under_maintenance", status_reason="Motor 4 bearing replacement"),
        ]
        for d in (drones[0], drones[1], drones[5]):
            DroneBatteryCompatibility.objects.create(drone=d, battery_profile=p6s, batteries_per_flight=2)
        DroneBatteryCompatibility.objects.create(drone=drones[2], battery_profile=psmart)
        for d in (drones[3], drones[4]):
            DroneBatteryCompatibility.objects.create(drone=d, battery_profile=pfw)

        bats = []
        for i in range(1, 9):
            bats.append(Battery.objects.create(battery_id=f"B6S-{i:02d}", name=f"Hexa pack {i}", profile=p6s, serial_number=f"DEMO-EP6S-{1000 + i}", registered_by=a,
                                               acquisition_date=timezone.localdate() - timedelta(days=200 + i), initial_condition="serviceable",
                                               next_inspection_due=timezone.localdate() + timedelta(days=30 if i != 7 else -1)))
        for i in range(1, 5):
            bats.append(Battery.objects.create(battery_id=f"BSM-{i:02d}", name=f"Scout smart {i}", profile=psmart, registered_by=officers[1], initial_condition="serviceable"))
        for i in range(1, 5):
            bats.append(Battery.objects.create(battery_id=f"BLI-{i:02d}", name=f"Wing pack {i}", profile=pfw, registered_by=officers[2], initial_condition="serviceable"))
        bats[5].status, bats[5].status_reason = "restricted", "Slight puffing observed – quarantined pending inspection"
        bats[5].save()

        ch = [
            Charger.objects.create(charger_id="CH-01", name="Dual-channel bench charger", manufacturer="Example Charge", model="DC-1400", registered_by=a,
                                   specifications={"Channels": "2", "Max power": "2 × 700 W", "Max current": "25 A"}),
            Charger.objects.create(charger_id="CH-02", name="Smart battery hub", manufacturer="Example Aero", model="Hub-4", registered_by=a, specifications={"Ports": "4"}),
            Charger.objects.create(charger_id="CH-03", name="Field charger", manufacturer="Example Charge", model="FC-400", registered_by=a, specifications={"Max power": "400 W"}),
        ]
        ch[0].compatible_profiles.set([p6s, pfw])
        ch[1].compatible_profiles.set([psmart])
        ch[2].compatible_profiles.set([p6s, pfw])

        prof_bats = {p6s.id: [b for b in bats if b.profile_id == p6s.id and b.status == "available"],
                     psmart.id: [b for b in bats if b.profile_id == psmart.id], pfw.id: [b for b in bats if b.profile_id == pfw.id]}
        locations = ["North range", "Riverbank sector", "Training ground", "Bridge corridor", "Depot perimeter"]
        flyable = drones[:5]
        for day in range(30, 0, -1):
            date_base = timezone.localtime(now - timedelta(days=day)).replace(hour=7, minute=0, second=0, microsecond=0)
            for _ in range(random.choice([0, 1, 1, 2, 3])):
                d = random.choice(flyable)
                prof = d.compatible_battery_profiles.first()
                per = d.dronebatterycompatibility_set.first().batteries_per_flight
                start = date_base + timedelta(minutes=random.randint(0, 9 * 60))
                if Flight.objects.filter(drone=d, start_at__lt=start + timedelta(hours=2), end_at__gt=start - timedelta(hours=1)).exists():
                    continue
                dur = random.randint(18, 75 if prof.id == pfw.id else 38)
                f = Flight.objects.create(flight_code=self._code(Flight, "flight_code", "FLT", start), drone=d, flight_date=start.date(), start_at=start,
                                          end_at=start + timedelta(minutes=dur), duration_minutes=dur, outcome="normal", remarks=random.choice(["Routine sortie", "Mapping run completed", "Training sortie", "Perimeter patrol", ""]),
                                          location=random.choice(locations), reported_by=random.choice(officers), verification_status=random.choice(["verified", "verified", "submitted"]))
                crew = random.sample(officers, random.choice([2, 2, 3]))
                FlightCrew.objects.create(flight=f, officer=crew[0], role="responsible")
                FlightCrew.objects.create(flight=f, officer=crew[1], role="pilot")
                if len(crew) > 2:
                    FlightCrew.objects.create(flight=f, officer=crew[2], role="observer")
                pack = random.sample(prof_bats[prof.id], per)
                for seq, b in enumerate(pack, 1):
                    iv = Decimal(str(round(float(prof.max_charge_voltage) - random.uniform(0, 0.15), 2)))
                    drop = random.uniform(0.18, 0.32) * float(prof.max_charge_voltage - prof.min_voltage)
                    fv = Decimal(str(round(float(iv) - drop, 2)))
                    soc_i, soc_f = (Decimal("98"), Decimal(str(random.randint(25, 45)))) if random.random() < 0.6 else (None, None)
                    FlightBattery.objects.create(flight=f, battery=b, sequence=seq, initial_voltage=iv, final_voltage=fv, initial_soc=soc_i, final_soc=soc_f,
                                                 consumed_mah=random.randint(int(prof.rated_capacity_mah * 0.5), int(prof.rated_capacity_mah * 0.72)) if random.random() < 0.3 else None)
                    cs_start = f.end_at + timedelta(minutes=random.randint(20, 90))
                    cs_dur = random.randint(45, 95)
                    ChargingSession.objects.create(session_code=self._code(ChargingSession, "session_code", "CHG", cs_start), battery=b, operator=random.choice(officers),
                                                   charger=ch[1] if prof.id == psmart.id else random.choice([ch[0], ch[2]]), start_at=cs_start,
                                                   end_at=cs_start + timedelta(minutes=cs_dur), duration_minutes=cs_dur, initial_voltage=fv,
                                                   final_voltage=Decimal(str(round(float(prof.max_charge_voltage) - random.uniform(0, 0.06), 2))),
                                                   charge_current_a=prof.recommended_charge_current_a, charge_voltage_v=prof.recommended_charge_voltage,
                                                   temp_before_c=Decimal(str(random.randint(28, 36))), temp_after_c=Decimal(str(random.randint(30, 38))),
                                                   delivered_mah=random.randint(int(prof.rated_capacity_mah * 0.5), int(prof.rated_capacity_mah * 0.7)) if random.random() < 0.4 else None)

        # A partially charged (storage) session to show that sessions ≠ cycles.
        s = now - timedelta(days=3, hours=2)
        ChargingSession.objects.create(session_code=self._code(ChargingSession, "session_code", "CHG", s), battery=bats[7], operator=officers[3], charger=ch[0], start_at=s,
                                       end_at=s + timedelta(minutes=12), duration_minutes=12, initial_voltage=Decimal("22.6"), final_voltage=Decimal("22.9"), remarks="Storage charge only")
        # A session currently in progress.
        s = now - timedelta(minutes=40)
        ChargingSession.objects.create(session_code=self._code(ChargingSession, "session_code", "CHG", s), battery=bats[3], operator=officers[4], charger=ch[0], start_at=s,
                                       initial_voltage=Decimal("21.4"), remarks="Charging for tomorrow's booking")
        bats[3].status = "charging"
        bats[3].save()

        for b, cap in ((bats[0], 15120), (bats[1], 14050), (bats[8], 4710)):
            BatteryHealthMeasurement.objects.create(battery=b, measured_at=now - timedelta(days=10), method="charger_capacity_test", measured_capacity_mah=cap,
                                                    reference_capacity_mah=b.profile.rated_capacity_mah, soh_percent=(Decimal(cap) / b.profile.rated_capacity_mah * 100).quantize(Decimal("0.1")),
                                                    measured_by=officers[2], remarks="Discharge at 0.5C to profile minimum voltage")
        BatteryCycleReading.objects.create(battery=bats[9], cycle_count=47, source="Smart battery BMS readout", recorded_at=now - timedelta(days=5), recorded_by=officers[5])

        for d in drones[:4]:
            Inspection.objects.create(drone=d, inspected_by=officers[2], inspected_at=now - timedelta(days=random.randint(5, 25)), observations="Pre-season airframe, props, wiring and link check.",
                                      outcome="pass", condition="serviceable", next_inspection_due=d.next_inspection_due)
        Inspection.objects.create(battery=bats[5], inspected_by=officers[5], inspected_at=now - timedelta(days=1), observations="Pack shows slight swelling on one side.",
                                  outcome="fail", condition="unserviceable", swelling_observed=True, corrective_action="Quarantined in fire-safe bag; do not charge.", status="open")
        f_issue = Flight.objects.filter(drone=drones[1]).order_by("-start_at").first()
        if f_issue:
            f_issue.outcome = "issue"
            f_issue.save()
            DroneIssue.objects.create(drone=drones[1], flight=f_issue, description="Intermittent telemetry dropouts beyond 1.2 km.", category="Communication link",
                                      severity="medium", observed_at=f_issue.end_at - timedelta(minutes=5), reported_by=f_issue.reported_by,
                                      immediate_action="Mission shortened; returned to home.", follow_up="Check antenna connectors and RF module.", status="under_review")
        DroneIssue.objects.create(drone=drones[5], description="Motor 4 bearing noise and vibration.", category="Propulsion", severity="high", grounding=True,
                                  observed_at=now - timedelta(days=4), reported_by=officers[3], immediate_action="Grounded.", status="open")
        old = DroneIssue.objects.create(drone=drones[0], description="Gimbal drift after landing.", category="Camera / payload", severity="low",
                                        observed_at=now - timedelta(days=20), reported_by=officers[4], status="closed", resolution_notes="Gimbal recalibrated.",
                                        resolved_by=officers[2], resolved_at=now - timedelta(days=18), verified_by=officers[0], verified_at=now - timedelta(days=17))
        MaintenanceRecord.objects.create(drone=drones[5], title="Replace motor 4 bearing", description="Bearing noise reported", status="in_progress", started_at=now - timedelta(days=3), performed_by=officers[5])
        MaintenanceRecord.objects.create(drone=drones[0], title="Gimbal recalibration", status="completed", completed_at=now - timedelta(days=18), work_done="IMU and gimbal recalibrated.",
                                         performed_by=officers[2], related_issue=old)

        # Bookings through the real engine (validation + reservations).
        tomorrow = timezone.localtime(now + timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
        b1, _ = engine.create_booking(officers[3], {"drone": drones[0], "batteries": bats[0:2], "start_at": tomorrow, "end_at": tomorrow + timedelta(hours=3),
                                                     "responsible_officer": officers[3], "personnel": [{"officer": officers[4], "role": "pilot"}],
                                                     "purpose_category": "Survey / mapping", "purpose_remarks": "Flood-plain mapping"})
        engine.assign_reviewer(b1.id, officers[1], officers[0])
        engine.approve(b1.id, officers[1], "Approved for mapping task")
        b2, _ = engine.create_booking(officers[4], {"drone": drones[2], "batteries": bats[8:10], "start_at": tomorrow + timedelta(hours=1), "end_at": tomorrow + timedelta(hours=2),
                                                     "responsible_officer": officers[4], "personnel": [], "purpose_category": "Training"})
        engine.assign_reviewer(b2.id, officers[0], officers[2])
        engine.create_booking(officers[5], {"drone": drones[3], "batteries": bats[12:14], "start_at": tomorrow + timedelta(days=1), "end_at": tomorrow + timedelta(days=1, hours=4),
                                            "responsible_officer": officers[5], "personnel": [{"officer": officers[2], "role": "technical_support"}],
                                            "purpose_category": "Inspection", "purpose_remarks": "Bridge corridor inspection"})
        today_slot = timezone.localtime(now).replace(second=0, microsecond=0) - timedelta(minutes=50)
        b4, _ = engine.create_booking(officers[1], {"drone": drones[1], "batteries": bats[2:3] + bats[4:5], "start_at": today_slot + timedelta(hours=1, minutes=10), "end_at": today_slot + timedelta(hours=3),
                                                     "responsible_officer": officers[1], "personnel": [{"officer": officers[3], "role": "observer"}], "purpose_category": "Surveillance"})
        engine.assign_reviewer(b4.id, officers[0], officers[1])
        engine.approve(b4.id, officers[0])

    def _code(self, model, field, prefix, at):
        p = f"{prefix}-{timezone.localtime(at):%Y%m%d}"
        n = model.objects.filter(**{f"{field}__startswith": p}).count() + 1
        return f"{p}-{n:03d}"


