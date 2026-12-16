import { Navigate, createBrowserRouter } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import LoginPage from '@/pages/Login';
import RegisterPage from '@/pages/Register';
import VerifyEmailPage from '@/pages/VerifyEmail';
import ForgotPasswordPage from '@/pages/ForgotPassword';
import ResetPasswordPage from '@/pages/ResetPassword';
import HomePage from '@/pages/Home';
import FamilyMePage from '@/pages/FamilyMe';
import FamilyViewPage from '@/pages/FamilyView';
import FeedPage from '@/pages/Feed';
import AnnouncementDetailPage from '@/pages/AnnouncementDetail';
import MessagesPage from '@/pages/Messages';
import SearchPage from '@/pages/Search';
import PlaydatesPage from '@/pages/PlaydatesPage/PlaydatesPage';
import AdminPage from '@/pages/AdminPage/AdminPage';
import { RequireAuth } from '@/components/RequireAuth';
import { RouteError } from '@/components/RouteError';

export const routes = [
  {
    errorElement: <RouteError />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/verify-email', element: <VerifyEmailPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/family/me', element: <FamilyMePage /> },
          { path: '/family/:id', element: <FamilyViewPage /> },
          { path: '/feed', element: <FeedPage /> },
          { path: '/post/:id', element: <AnnouncementDetailPage /> },
          // One page for both, so choosing a conversation at md+ never
          // remounts the list (messages-two-pane, Accessibility req 14).
          { path: '/messages', element: <MessagesPage /> },
          { path: '/messages/:userId', element: <MessagesPage /> },
          { path: '/search', element: <SearchPage /> },
          { path: '/playdates', element: <PlaydatesPage /> },
          { path: '/admin', element: <AdminPage /> },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
] satisfies RouteObject[];

/** Opt in to React Router v7 behaviour now so the v7 upgrade is a no-op. */
export const routerFutureFlags = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

export const providerFutureFlags = { v7_startTransition: true } as const;

export function createAppRouter() {
  return createBrowserRouter(routes, { future: routerFutureFlags });
}
