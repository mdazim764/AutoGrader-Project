import { Link, useLocation } from "react-router-dom";

export default function Navbar({ user, onLogout }) {
  const { pathname } = useLocation();

  const navClass = (to) =>
    `rounded px-3 py-1.5 text-sm font-medium transition ${
      pathname === to ? "bg-blue-600 text-white" : "text-gray-300 hover:bg-gray-800 hover:text-white"
    }`;

  return (
    <nav className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 bg-gray-950 px-6 py-3 text-white">
      <div className="flex items-center gap-4">
        <Link to="/" className="text-base font-bold tracking-tight">
          AutoGrader <span className="text-blue-400">· PrepOS</span>
        </Link>
        <div className="flex items-center gap-1">
          <Link to="/" className={navClass("/")}>
            Student Dashboard
          </Link>
          <Link to="/prep" className={navClass("/prep")}>
            PrepOS Workspace
          </Link>
          {user?.role === "INSTRUCTOR" && (
            <Link to="/instructor" className={navClass("/instructor")}>
              Instructor
            </Link>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 text-sm">
        {user && <span className="text-gray-400">{user.name}</span>}
        {onLogout && (
          <button
            onClick={onLogout}
            className="rounded border border-gray-700 px-3 py-1 text-xs hover:bg-gray-800"
          >
            Logout
          </button>
        )}
      </div>
    </nav>
  );
}