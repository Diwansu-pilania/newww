import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import AppShell from "./components/layout/AppShell";
import { Spinner } from "./components/ui";
import { useAuth } from "./lib/auth";
import { RealtimeProvider } from "./lib/realtime";
import Login from "./pages/Login";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Assets = lazy(() => import("./pages/Assets"));
const DroneProfile = lazy(() => import("./pages/DroneProfile"));
const BatteryProfile = lazy(() => import("./pages/BatteryProfile"));
const ChargerDetail = lazy(() => import("./pages/ChargerDetail"));
const DroneUpdates = lazy(() => import("./pages/DroneUpdates"));
const FlightDetail = lazy(() => import("./pages/FlightDetail"));
const Charging = lazy(() => import("./pages/Charging"));
const Bookings = lazy(() => import("./pages/Bookings"));
const NewBooking = lazy(() => import("./pages/NewBooking"));
const BookingDetail = lazy(() => import("./pages/BookingDetail"));
const Reports = lazy(() => import("./pages/Reports"));
const Officers = lazy(() => import("./pages/Officers"));
const OfficerDetail = lazy(() => import("./pages/OfficerDetail"));
const Notifications = lazy(() => import("./pages/Notifications"));
const SettingsPage = lazy(() => import("./pages/Settings"));

export default function App() {
  const { state, loading } = useAuth();
  if (loading) return <Spinner label="Connecting to the portal…" />;
  if (!state) return <Login offline />;
  if (!state.authenticated) return <Login />;
  return (
    <RealtimeProvider>
      <AppShell>
        <Suspense fallback={<Spinner />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/assets" element={<Assets />} />
            <Route path="/assets/drones/:id" element={<DroneProfile />} />
            <Route path="/assets/batteries/:id" element={<BatteryProfile />} />
            <Route path="/assets/chargers/:id" element={<ChargerDetail />} />
            <Route path="/updates" element={<DroneUpdates />} />
            <Route path="/updates/flights/:id" element={<FlightDetail />} />
            <Route path="/charging" element={<Charging />} />
            <Route path="/bookings" element={<Bookings />} />
            <Route path="/bookings/new" element={<NewBooking />} />
            <Route path="/bookings/:id" element={<BookingDetail />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/officers" element={<Officers />} />
            <Route path="/officers/:id" element={<OfficerDetail />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </RealtimeProvider>
  );
}
