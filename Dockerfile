FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py evidence.py public_app.py quota.py ./
COPY static ./static
ENV PYTHONUNBUFFERED=1 DATA_DIR=/data
RUN mkdir /data
EXPOSE 10000
CMD ["sh", "-c", "exec gunicorn public_app:application --bind 0.0.0.0:${PORT:-10000} --workers 1 --threads 4 --timeout 150 --limit-request-line 4094 --limit-request-field_size 8190"]
