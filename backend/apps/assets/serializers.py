import re

from rest_framework import serializers

from apps.accounts.views import officer_brief

from .models import Battery, BatteryProfile, Charger, Drone, DroneBatteryCompatibility, DroneCategory

ID_RE = re.compile(r"^[A-Z0-9][A-Z0-9\-_/]{0,29}$")


def clean_asset_id(v, label):
    v = (v or "").strip().upper()
    if not ID_RE.match(v):
        raise serializers.ValidationError(f"{label} may contain letters, digits, '-', '_' or '/' (max 30 characters).")
    return v


class OfficerBriefField(serializers.Field):
    def to_representation(self, value):
        return officer_brief(value)


class DroneCategorySerializer(serializers.ModelSerializer):
    drone_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = DroneCategory
        fields = ["id", "name", "description", "active", "sort_order", "drone_count"]


class BatteryProfileSerializer(serializers.ModelSerializer):
    created_by = OfficerBriefField(read_only=True)
    battery_count = serializers.SerializerMethodField()

    class Meta:
        model = BatteryProfile
        fields = "__all__"
        read_only_fields = ["created_by", "created_at"]

    def get_battery_count(self, obj):
        return obj.batteries.count()

    def validate(self, attrs):
        g = lambda k: attrs.get(k, getattr(self.instance, k, None) if self.instance else None)  # noqa: E731
        if g("max_charge_voltage") is not None and g("nominal_voltage") is not None and g("max_charge_voltage") < g("nominal_voltage"):
            raise serializers.ValidationError({"max_charge_voltage": "Maximum charge voltage cannot be below the nominal voltage."})
        if g("min_voltage") is not None and g("nominal_voltage") is not None and g("min_voltage") >= g("nominal_voltage"):
            raise serializers.ValidationError({"min_voltage": "Minimum voltage must be below the nominal voltage."})
        return attrs


class DroneSerializer(serializers.ModelSerializer):
    registered_by = OfficerBriefField(read_only=True)
    category_name = serializers.CharField(source="category.name", read_only=True)
    compatible_profiles = serializers.PrimaryKeyRelatedField(source="compatible_battery_profiles", many=True, queryset=BatteryProfile.objects.all(), required=False)

    class Meta:
        model = Drone
        fields = [
            "id", "drone_id", "name", "category", "category_name", "manufacturer", "model", "serial_number", "registration_date",
            "registered_by", "specifications", "initial_condition", "status", "status_reason", "status_changed_at",
            "inspection_interval_days", "next_inspection_due", "remarks", "compatible_profiles", "created_at", "updated_at",
        ]
        read_only_fields = ["registered_by", "status_changed_at", "created_at", "updated_at"]

    def validate_drone_id(self, v):
        v = clean_asset_id(v, "Drone ID")
        qs = Drone.objects.filter(drone_id=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(f"Drone ID {v} is already registered.")
        return v

    def validate_serial_number(self, v):
        v = (v or "").strip()
        if v:
            qs = Drone.objects.filter(serial_number=v)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError("Another drone already has this serial number.")
        return v

    def validate_specifications(self, v):
        if not isinstance(v, dict):
            raise serializers.ValidationError("Specifications must be a list of name/value pairs.")
        return {str(k).strip()[:80]: str(val).strip()[:200] for k, val in v.items() if str(k).strip()}

    def _set_compat(self, drone, profiles):
        if profiles is None:
            return
        DroneBatteryCompatibility.objects.filter(drone=drone).exclude(battery_profile__in=profiles).delete()
        for p in profiles:
            DroneBatteryCompatibility.objects.get_or_create(drone=drone, battery_profile=p)

    def create(self, validated):
        profiles = validated.pop("compatible_battery_profiles", None)
        drone = Drone.objects.create(**validated)
        self._set_compat(drone, profiles)
        return drone

    def update(self, instance, validated):
        profiles = validated.pop("compatible_battery_profiles", None)
        for k, v in validated.items():
            setattr(instance, k, v)
        instance.save()
        self._set_compat(instance, profiles)
        return instance


class BatterySerializer(serializers.ModelSerializer):
    registered_by = OfficerBriefField(read_only=True)
    custodian_detail = serializers.SerializerMethodField()
    profile_name = serializers.CharField(source="profile.name", read_only=True)
    compatible_drones = serializers.SerializerMethodField()

    class Meta:
        model = Battery
        fields = [
            "id", "battery_id", "name", "profile", "profile_name", "serial_number", "acquisition_date", "registration_date",
            "registered_by", "initial_condition", "status", "status_reason", "status_changed_at", "custodian", "custodian_detail",
            "next_inspection_due", "remarks", "compatible_drones", "created_at", "updated_at",
        ]
        read_only_fields = ["registered_by", "status_changed_at", "created_at", "updated_at"]

    def get_custodian_detail(self, obj):
        return officer_brief(obj.custodian)

    def get_compatible_drones(self, obj):
        return [{"id": d.id, "drone_id": d.drone_id, "name": d.name} for d in obj.profile.compatible_drones.all()]

    def validate_battery_id(self, v):
        v = clean_asset_id(v, "Battery ID")
        qs = Battery.objects.filter(battery_id=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(f"Battery ID {v} is already registered.")
        return v

    def validate_serial_number(self, v):
        v = (v or "").strip()
        if v:
            qs = Battery.objects.filter(serial_number=v)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError("Another battery already has this serial number.")
        return v


class ChargerSerializer(serializers.ModelSerializer):
    registered_by = OfficerBriefField(read_only=True)
    compatible_profile_names = serializers.SerializerMethodField()

    class Meta:
        model = Charger
        fields = ["id", "charger_id", "name", "manufacturer", "model", "serial_number", "specifications", "compatible_profiles",
                  "compatible_profile_names", "status", "remarks", "registered_by", "registration_date", "created_at"]
        read_only_fields = ["registered_by", "created_at"]

    def get_compatible_profile_names(self, obj):
        return [p.name for p in obj.compatible_profiles.all()]

    def validate_charger_id(self, v):
        v = clean_asset_id(v, "Charger ID")
        qs = Charger.objects.filter(charger_id=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(f"Charger ID {v} is already registered.")
        return v

    def validate_specifications(self, v):
        if not isinstance(v, dict):
            raise serializers.ValidationError("Specifications must be name/value pairs.")
        return v
