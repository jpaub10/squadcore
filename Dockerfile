# ── 1) Frontend (React + Vite + PWA) ──
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# las Novedades de la app se leen del CHANGELOG.md de la raíz (src/lib/changelog.ts → ../../../CHANGELOG.md)
COPY CHANGELOG.md /CHANGELOG.md
RUN npm run build

# ── 2) Backend (Rust · Axum) ──
FROM rust:1-bookworm AS server
WORKDIR /src
COPY server/Cargo.toml server/Cargo.lock ./
# cachear dependencias
RUN mkdir src && echo "fn main(){}" > src/main.rs && cargo build --release && rm -rf src
COPY server/src ./src
RUN touch src/main.rs && cargo build --release

# ── 3) Imagen final ligera (~40 MB) ──
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd -r -u 10001 squad && mkdir -p /app/data && chown squad /app/data
WORKDIR /app
COPY --from=server /src/target/release/squadcore-server /app/squadcore-server
COPY --from=web /web/dist /app/public
COPY firestore.rules /app/firestore.rules
ENV STATIC_DIR=/app/public DATA_DIR=/app/data PORT=10000 RUST_LOG=info
USER squad
EXPOSE 10000
CMD ["/app/squadcore-server"]
