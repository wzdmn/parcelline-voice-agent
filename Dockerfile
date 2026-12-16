FROM python:3.12-slim
WORKDIR /app
COPY server.py dialogue.py support.py demo.html ./
RUN mkdir -p /data && chown 10001:10001 /data
ENV PORT=8000 PARCELLINE_DB=/data/parcelline.sqlite3
USER 10001:10001
EXPOSE 8000
CMD ["python", "-B", "-u", "server.py"]
