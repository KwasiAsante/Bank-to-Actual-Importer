# T2 spike: Chromium in a container on a virtual screen, viewed through noVNC.
# Throwaway test image for bank-to-actual-importer; not the product. See README.md.
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium chromium-sandbox xvfb x11vnc numlockx novnc websockify fluxbox \
      fonts-liberation fonts-dejavu-core ca-certificates tini procps \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

# Non-root user: Chromium keeps its sandbox, and nothing runs as root.
RUN useradd --create-home --shell /bin/bash browser
COPY start.sh /usr/local/bin/start.sh
RUN chmod 755 /usr/local/bin/start.sh

RUN mkdir -p /home/browser/profile && chown browser:browser /home/browser/profile
USER browser
WORKDIR /home/browser
ENV DISPLAY=:99
EXPOSE 6080
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/start.sh"]
