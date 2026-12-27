import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./auth/AuthContext.js";
import HomePage from "./pages/HomePage.js";
import MatchPage from "./pages/MatchPage.js";
import LoginPage from "./pages/LoginPage.js";
import SignupPage from "./pages/SignupPage.js";
import ProfilePage from "./pages/ProfilePage.js";
import LeaderboardPage from "./pages/LeaderboardPage.js";

interface NavItemProps {
  to: string;
  children: ReactNode;
  onClick?(): void;
}

function NavItem({ to, children, onClick }: NavItemProps) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        `rounded-lg px-3 py-2 text-sm font-medium transition ${
          isActive ? "bg-accent/15 text-accent-2" : "text-dim hover:bg-surface-2 hover:text-ink"
        }`
      }
    >
      {children}
    </NavLink>
  );
}

function MenuIcon({ open }: { open: boolean }) {
  // Hamburger when closed, X when open — one button, no layout shift.
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-6"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      {open ? (
        <>
          <line x1="6" y1="6" x2="18" y2="18" />
          <line x1="18" y1="6" x2="6" y2="18" />
        </>
      ) : (
        <>
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </>
      )}
    </svg>
  );
}

function Navbar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the mobile menu whenever the route changes (link was tapped).
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const links = (
    <>
      <NavItem to="/">Home</NavItem>
      <NavItem to="/match/demo">Match centre</NavItem>
      <NavItem to="/leaderboard">Leaderboard</NavItem>
      {user ? (
        <>
          <NavItem to="/profile">Profile</NavItem>
          <button
            type="button"
            onClick={logout}
            className="rounded-lg px-3 py-2 text-left text-sm font-medium text-dim transition hover:bg-surface-2 hover:text-ink"
          >
            Log out
          </button>
        </>
      ) : (
        <>
          <NavItem to="/login">Log in</NavItem>
          <NavItem to="/signup">Sign up</NavItem>
        </>
      )}
    </>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-pitch/90 backdrop-blur">
      <nav
        aria-label="Main navigation"
        className="mx-auto max-w-6xl px-3 py-2.5 sm:px-4 sm:py-3"
      >
        <div className="flex items-center gap-2">
          <NavLink to="/" className="flex items-center gap-2 font-black tracking-tight">
            <span
              aria-hidden="true"
              className="flex size-8 items-center justify-center rounded-lg bg-accent text-sm font-black text-pitch"
            >
              K
            </span>
            <span>
              Krikbuzz <span className="text-accent-2">Live</span>
            </span>
          </NavLink>

          {/* Desktop: inline links */}
          <div className="ml-auto hidden items-center gap-1 md:flex">{links}</div>

          {/* Mobile: hamburger */}
          <button
            type="button"
            className="ml-auto rounded-lg border border-line p-2 text-dim transition hover:border-accent/40 hover:text-ink md:hidden"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="sr-only">{menuOpen ? "Close menu" : "Open menu"}</span>
            <MenuIcon open={menuOpen} />
          </button>
        </div>

        {/* Mobile: collapsible panel */}
        {menuOpen && (
          <div
            id="mobile-menu"
            className="mt-2 flex flex-col gap-1 border-t border-line pt-2 md:hidden"
          >
            {links}
          </div>
        )}
      </nav>
    </header>
  );
}

/** Redirects anonymous visitors to /login, remembering where they came from. */
function RequireAuth({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/match/:matchId" element={<MatchPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route
            path="/profile"
            element={
              <RequireAuth>
                <ProfilePage />
              </RequireAuth>
            }
          />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/leaderboard/:matchId" element={<LeaderboardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <footer className="border-t border-line py-4 text-center text-xs text-dim">
        Krikbuzz Live — real-time cricket for every fan.
      </footer>
    </div>
  );
}
