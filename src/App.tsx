import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ProtectedRoute } from './components/ProtectedRoute';
import { UpdatePromptModal } from './components/UpdatePromptModal';
import { AuthProvider } from './contexts/AuthContext';
import { UpdateProvider } from './contexts/UpdateContext';
import { subscribeNativePushNotificationClicks } from './lib/push';
import { CreateEventPage } from './pages/CreateEventPage';
import { EventChatPage } from './pages/EventChatPage';
import { EventDetailPage } from './pages/EventDetailPage';
import { EventItineraryPage } from './pages/EventItineraryPage';
import { FriendsPage } from './pages/FriendsPage';
import { HomeBulletinPage } from './pages/HomeBulletinPage';
import { InviteLandingPage } from './pages/InviteLandingPage';
import { LoginPage } from './pages/LoginPage';
import { PersonalAvailabilityPage } from './pages/PersonalAvailabilityPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  const navigate = useNavigate();

  useEffect(() => {
    return subscribeNativePushNotificationClicks((path) => {
      navigate(path);
    });
  }, [navigate]);

  // Smoothly keep focused form fields visible above the mobile soft keyboard after viewport resize.
  useEffect(() => {
    let timerId: number | null = null;

    function handleFocusIn(event: FocusEvent) {
      const target = event.target;
      if (
        !(
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement
        )
      ) {
        return;
      }
      if (target.dataset.noAutoscroll === 'true') return;
      if (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')) {
        return;
      }

      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        if (document.activeElement === target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 260);
    }

    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  return (
    <AuthProvider>
      <UpdateProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/invite/:code" element={<InviteLandingPage />} />

          <Route
            element={
              <ProtectedRoute>
                <AppShell />
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<HomeBulletinPage />} />
            <Route path="/friends" element={<FriendsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          <Route
            path="/settings/availability"
            element={
              <ProtectedRoute>
                <PersonalAvailabilityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/events/new"
            element={
              <ProtectedRoute>
                <CreateEventPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/events/:id"
            element={
              <ProtectedRoute>
                <EventDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/events/:id/chat"
            element={
              <ProtectedRoute>
                <EventChatPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/events/:id/itinerary"
            element={
              <ProtectedRoute>
                <EventItineraryPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <UpdatePromptModal />
      </UpdateProvider>
    </AuthProvider>
  );
}
