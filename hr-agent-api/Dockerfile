FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
# Keep in sync with ../database/migrations (duplicated so the compose build context is self-contained).
COPY migrations ./migrations
ENV MIGRATIONS_PATH=/app/migrations
EXPOSE 8000
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]
