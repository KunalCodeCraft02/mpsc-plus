"use client";

export default function GlobalError({ reset }) {
  return (
    <html lang="en">
      <body>
        <main style={{ fontFamily: "sans-serif", margin: "15vh auto", maxWidth: 480, padding: 24, textAlign: "center" }}>
          <h1>Something went wrong</h1>
          <p>We could not load MPSC Pulse. Please try again.</p>
          <button type="button" onClick={() => reset()}>Try again</button>
        </main>
      </body>
    </html>
  );
}
