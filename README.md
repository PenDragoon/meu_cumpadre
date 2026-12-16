# 🎙️ Meu Cumpadre — Discord English Tutor (Gemini 4 Live)

Bot de voz pessoal para o Discord que entra na call com você, conversa em inglês em tempo real usando a **Gemini Live API (`gemini-4-live`)**, espera pacientemente você terminar de falar e te ajuda a corrigir pronúncia, gramática e vocabulário **por voz** (com transcrição ao vivo e resumo no chat).

## ✨ O que ele faz
- **Conversação em tempo real (áudio → áudio)** usando `gemini-4-live` com baixa latência.
- **Espera você terminar de falar** (VAD ajustado para pausas naturais de quem está aprendendo — padrão `1300 ms`, configurável no `.env`).
- **Correção por voz**: responde naturalmente ao que você quis dizer, corrige 1–2 pontos importantes com a forma mais natural, explica rapidinho o motivo e convida você a repetir a frase.
- **Transcrição ao vivo no chat** + **Resumo final (`/resumo` ou `/sair`)** com os erros, formas corretas e vocabulário aprendido.
- **Troca de tema, nível e voz em tempo real** sem precisar sair da call (`/tema`, `/nivel`, `/voz`).
- **Proteção contra gasto à toa**: encerra automaticamente se você sair da call ou ficar em silêncio por 5 minutos.

---

## 🛠️ Passo a passo para configurar (5 minutos)

### 1. Criar o Bot no Discord
1. Acesse o [Discord Developer Portal](https://discord.com/developers/applications) e clique em **New Application**.
2. Dê um nome (ex.: `English Tutor`) e copie o **Application ID** (na aba *General Information*) → esse é o `DISCORD_CLIENT_ID`.
3. Vá na aba **Bot**:
   - Clique em **Reset Token** e copie o token → esse é o `DISCORD_TOKEN`.
4. Vá em **OAuth2 → URL Generator**:
   - Em **Scopes**, marque: `bot` e `applications.commands`.
   - Em **Bot Permissions**, marque:
     - `Connect`
     - `Speak`
     - `Send Messages`
     - `View Channels`
   - Abra a URL gerada no navegador e adicione o bot ao seu servidor privado.
5. *(Opcional, mas recomendado)* Ative o **Modo Desenvolvedor** no Discord (*Configurações → Avançado → Modo Desenvolvedor*), clique com o botão direito no ícone do seu servidor → **Copiar ID do servidor** → esse é o `DISCORD_GUILD_ID` (faz os comandos `/` aparecerem na hora).

### 2. Pegar sua chave da Gemini API
1. Acesse o [Google AI Studio — API Keys](https://aistudio.google.com/apikey).
2. Crie uma chave de API vinculada ao seu projeto (ou crie um projeto novo) → essa é a `GEMINI_API_KEY`.

> **Importante:** A assinatura do app Gemini (*Google AI Pro / Ultra* em `gemini.google.com`) é separada do faturamento da **Gemini API** no Google AI Studio / Google Cloud. Verifique se sua chave foi criada no Google AI Studio com faturamento ativo (ou cota disponível) para `gemini-4-live`.

### 3. Configurar o `.env` e rodar
1. Copie `.env.example` para `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Preencha `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` (opcional) e `GEMINI_API_KEY` no arquivo `.env`.
3. Inicie o bot:
   ```powershell
   npm start
   ```

---

## 🎮 Comandos no Discord
Entre primeiro em um canal de voz no seu servidor e digite no chat:

| Comando | Descrição |
| :--- | :--- |
| `/meu-cumpadre [nivel] [voz]` | O Cumpadre entra na sua call para bater papo casual em inglês |
| `/memoria` | Mostra o que o Cumpadre lembra sobre você e suas conversas anteriores |
| `/lembrar <fato>` | Salva um fato novo na memória persistente |
| `/tema <assunto>` | Troca o tema da conversa na hora (ex.: `entrevista de emprego`, `viagem`, `daily standup`) |
| `/nivel <valor>` | Muda entre `Iniciante`, `Intermediário` ou `Avançado` |
| `/voz <nome>` | Troca a voz do tutor (`Aoede`, `Puck`, `Kore`, `Charon`, `Fenrir`, `Leda`) |
| `/resumo` | Gera um resumo das correções e vocabulário até agora |
| `/sair` | Encerra a call e envia o resumo completo da sessão |

## 💡 Dicas para melhor experiência
- **Use fones de ouvido** para evitar que o microfone capte a voz do próprio bot (eco pode disparar interrupções).
- Se sentir que o bot está interrompendo cedo demais enquanto você pensa em uma palavra, aumente `VAD_SILENCE_DURATION_MS` no `.env` (ex.: `1800` ou `2000`).
- Se quiser respostas ainda mais rápidas, diminua `VAD_SILENCE_DURATION_MS` para `900`–`1000`.
