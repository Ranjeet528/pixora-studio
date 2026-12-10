
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLogin = async (e) => {
    e.preventDefault();

    setError("");
    setLoading(true);

    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001"}/api/auth/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            email,
            password,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Login failed");
      }

      localStorage.setItem("pixora_token", data.access_token);
      localStorage.setItem("pixora_user", JSON.stringify(data.user));

      router.push("/");
    } catch (err) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#080B16] flex items-center justify-center px-5 py-10 text-white">

      <div className="w-full max-w-md">

        {/* Logo */}
        <Link href="/" className="flex justify-center mb-9">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-violet-500 to-purple-700 flex items-center justify-center text-xl font-bold shadow-lg shadow-purple-500/20">
              P
            </div>

            <span className="text-2xl font-bold tracking-wide">
              Pixora <span className="text-purple-400">Studio</span>
            </span>
          </div>
        </Link>

        {/* Login Card */}
        <div className="bg-[#111626] border border-white/10 rounded-2xl p-7 sm:p-9 shadow-2xl">

          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold mb-3">
              Welcome Back
            </h1>

            <p className="text-gray-400 text-sm">
              Login to continue to your Pixora workspace.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">

            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Email Address
              </label>

              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                required
                autoComplete="email"
                className="w-full bg-[#080D1A] border border-white/10 rounded-xl px-4 py-3.5 text-white outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition"
              />
            </div>

            {/* Password */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Password
              </label>

              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
                autoComplete="current-password"
                className="w-full bg-[#080D1A] border border-white/10 rounded-xl px-4 py-3.5 text-white outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition"
              />
            </div>

            {/* Error */}
            {error && (
              <div className="bg-red-500/10 border border-red-500/20 text-red-400 rounded-xl px-4 py-3 text-sm">
                {error}
              </div>
            )}

            {/* Login Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl py-3.5 font-semibold transition shadow-lg shadow-purple-600/20"
            >
              {loading ? "Logging in..." : "Login to Account"}
            </button>

          </form>

          <div className="mt-7 text-center text-sm text-gray-400">
            Don't have an account?{" "}
            <Link
              href="/signup"
              className="text-purple-400 hover:text-purple-300 font-semibold"
            >
              Create Account
            </Link>
          </div>

        </div>

        <p className="text-center text-gray-600 text-xs mt-7">
          © 2026 Pixora Studio. All rights reserved.
        </p>

      </div>
    </main>
  );
}
