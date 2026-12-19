import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Navbar from "./components/layout/Navbar";
import Login from "./pages/Login";
import StudentDashboard from "./pages/StudentDashboard";
import InstructorDashboard from "./pages/InstructorDashboard";
import PrepOsWorkspace from "./pages/PrepOsWorkspace";

export default function App() {
  const token = localStorage.getItem("token");
  const user = JSON.parse(localStorage.getItem("user") || "null");

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    window.location.href = "/login";
  };

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-gray-950 text-gray-100">
        {token && <Navbar user={user} onLogout={handleLogout} />}
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/"
            element={token ? <StudentDashboard /> : <Navigate to="/login" replace />}
          />
          <Route
            path="/prep"
            element={token ? <PrepOsWorkspace /> : <Navigate to="/login" replace />}
          />
          <Route
            path="/instructor"
            element={
              token && user?.role === "INSTRUCTOR" ? (
                <InstructorDashboard />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route path="*" element={<Navigate to={token ? "/" : "/login"} replace />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}