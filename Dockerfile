FROM debian:trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 durandal \
    && mkdir /work && chown durandal:durandal /work

ARG TARGETARCH
ADD durandal-linux-${TARGETARCH}.tar.gz /usr/local/bin/

USER durandal
WORKDIR /work
RUN durandal --help
ENTRYPOINT ["durandal"]
