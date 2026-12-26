FROM node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94 AS gateway
COPY gateway.mjs /
USER node
CMD ["node","/gateway.mjs"]

FROM node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94 AS egress
COPY egress.mjs /
USER node
CMD ["node","/egress.mjs"]

FROM python:3.11.15-slim-bookworm@sha256:d29f48a31a8b408ed19272ca1e7b10ebae13b240a27e862d3d4217c528e2e0c3 AS manager
RUN pip install --no-cache-dir docker==7.1.0
COPY manager.py catalogue.py store.py practice.py /
COPY bridge /bridge
CMD ["python","-u","/manager.py"]
