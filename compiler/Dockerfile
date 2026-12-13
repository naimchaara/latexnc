# LaTeXNC Fast Private Compiler (ready for Hugging Face Spaces Docker / VPS / Fly.io)
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PORT=7860

RUN apt-get update && apt-get install -y --no-install-recommends \
    texlive-latex-base \
    texlive-latex-recommended \
    texlive-latex-extra \
    texlive-plain-generic \
    texlive-fonts-recommended \
    texlive-lang-french \
    texlive-lang-english \
    texlive-science \
    texlive-bibtex-extra \
    texlive-pictures \
    biber \
    latexmk \
    && rm -rf /var/lib/apt/lists/*

RUN apt-get update && apt-get install -y --no-install-recommends \
    texlive-fonts-extra \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server.mjs /app/server.mjs
RUN chown -R node:node /app

USER node
EXPOSE 7860

CMD ["node", "/app/server.mjs"]
