FROM python:3.12-slim
WORKDIR /app
COPY . .
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["python", "-u", "run_preview.py"]
