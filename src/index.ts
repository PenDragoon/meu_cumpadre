import {
  Client,
  Events,
  GatewayIntentBits,
  GuildMember,
  MessageFlags,
  REST,
  Routes,
  type ChatInputCommandInteraction,
  type SendableChannels,
} from 'discord.js';
import { generateDependencyReport } from '@discordjs/voice';
import { loadConfig } from './config.js';
import { slashCommands } from './discord/commands.js';
import { GuildVoiceSession } from './discord/voiceSession.js';
import {
  MemoryStore,
  formatMemoryForDiscord,
  type CefrLevel,
} from './memory/memoryStore.js';

const config = loadConfig();
const memoryStore = new MemoryStore();
const activeSessions = new Map<string, GuildVoiceSession>();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

async function registerSlashCommands(): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(config.discordToken);

  if (config.discordGuildId) {
    await rest.put(
      Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId),
      { body: slashCommands }
    );
    console.log(
      `[Commands] ${slashCommands.length} comandos registrados instantaneamente no servidor ${config.discordGuildId}.`
    );
  } else {
    await rest.put(Routes.applicationCommands(config.discordClientId), {
      body: slashCommands,
    });
    console.log(
      `[Commands] ${slashCommands.length} comandos registrados globalmente (pode levar alguns minutos para aparecer).`
    );
  }
}

function getSendableChannel(interaction: ChatInputCommandInteraction): SendableChannels | null {
  const ch = interaction.channel;
  if (ch && ch.isSendable()) {
    return ch;
  }
  return null;
}

async function handleEntrar(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guild || !(interaction.member instanceof GuildMember)) {
    await interaction.reply({
      content: 'Use este comando dentro de um servidor do Discord.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const voiceChannel = interaction.member.voice.channel;
  if (!voiceChannel) {
    await interaction.reply({
      content: '🎧 Entre primeiro em um canal de voz e depois use `/meu-cumpadre`!',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const existing = activeSessions.get(interaction.guild.id);
  if (existing) {
    await interaction.reply({
      content: '⚠️ Já existe uma sessão ativa neste servidor. Use `/sair` para encerrá-la primeiro.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const displayName = interaction.member.displayName || interaction.user.username;

  await interaction.deferReply();

  const userMemory = await memoryStore.load(interaction.user.id, displayName);
  const level = userMemory.englishProfile.cefrLevel;
  const voiceName = userMemory.englishProfile.preferredVoice ?? config.defaultVoiceName;

  const session = new GuildVoiceSession({
    voiceChannel,
    textChannel: getSendableChannel(interaction),
    ownerUserId: interaction.user.id,
    ownerDisplayName: displayName,
    config,
    preferences: { level, voiceName },
    memoryStore,
    userMemory,
    onEnded: () => {
      if (activeSessions.get(interaction.guild!.id) === session) {
        activeSessions.delete(interaction.guild!.id);
      }
    },
  });

  activeSessions.set(interaction.guild.id, session);

  try {
    await session.start();
    const memoryHint =
      userMemory.totalSessions > 0
        ? `🧠 Memória carregada (nível atual **${level}**, ${userMemory.totalSessions} papo(s) lembrados — vou adaptando conforme a gente conversa).`
        : `🧠 Nível inicial **${level}** (vou aprendendo seu nível real e me adaptando sozinho a cada call!).`;

    await interaction.editReply(
      [
        `🎙️ **Tô na área em ${voiceChannel.name}!** Pode puxar papo em inglês sobre WoW, dev, tech ou o que der na telha.`,
        memoryHint,
        '💡 Extras: `/giria`, `/memoria`, `/lembrar`, `/voz`, `/resumo`, `/sair`.',
      ].join('\n')
    );
  } catch (err) {
    session.destroy();
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Bot] Falha ao iniciar sessão:', err);
    await interaction.editReply(`❌ Não consegui iniciar a sessão de voz: ${msg}`);
  }
}

async function handleSair(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  const session = activeSessions.get(interaction.guildId);
  if (!session) {
    await interaction.reply({
      content: 'Não estou em nenhuma sessão ativa neste servidor.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();

  let summary = '';
  let savedMemory = false;
  try {
    const [sum, saved] = await Promise.all([
      session.generateSummary().catch((err) => {
        console.error('[Bot] Erro ao gerar resumo no /sair:', err);
        return '';
      }),
      session.persistSessionMemory(),
    ]);
    summary = sum;
    savedMemory = saved;
  } catch (err) {
    console.error('[Bot] Erro ao finalizar sessão no /sair:', err);
  }

  session.destroy();

  const memNote = savedMemory ? ' 🧠 *(Memória atualizada para a próxima call!)*' : '';
  const header = `👋 **Valeu pelo papo!**${memNote}`;
  const body = summary ? `${header}\n\n📝 **Resumo da conversa:**\n${summary}` : header;
  await interaction.editReply(body.slice(0, 2000));
}

async function handleTema(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  const session = activeSessions.get(interaction.guildId);
  if (!session) {
    await interaction.reply({
      content: 'Entre primeiro na call com `/meu-cumpadre` para trocar o tema.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const assunto = interaction.options.getString('assunto', true).trim();
  await interaction.deferReply();
  await session.updatePreferences({ topic: assunto });
  await interaction.editReply(`💬 Tema atualizado para: **${assunto}**`);
}

async function handleNivel(interaction: ChatInputCommandInteraction): Promise<void> {
  const level = interaction.options.getString('valor', true) as CefrLevel;
  const displayName =
    interaction.member instanceof GuildMember
      ? interaction.member.displayName
      : interaction.user.username;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const updated = await memoryStore.setManualLevel(interaction.user.id, displayName, level);

  if (interaction.guildId) {
    const session = activeSessions.get(interaction.guildId);
    if (session && session.ownerUserId === interaction.user.id) {
      session.refreshMemory(updated);
      await session.updatePreferences({ level });
    }
  }

  await interaction.editReply(
    `📊 Nível ajustado para **${level}** (salvo na memória — continuo me adaptando automaticamente conforme você evolui!).`
  );
}

async function handleVoz(interaction: ChatInputCommandInteraction): Promise<void> {
  const voiceName = interaction.options.getString('nome', true);
  const displayName =
    interaction.member instanceof GuildMember
      ? interaction.member.displayName
      : interaction.user.username;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await memoryStore.setPreferredVoice(interaction.user.id, displayName, voiceName);

  if (interaction.guildId) {
    const session = activeSessions.get(interaction.guildId);
    if (session && session.ownerUserId === interaction.user.id) {
      await session.updatePreferences({ voiceName });
    }
  }

  await interaction.editReply(`🗣️ Voz salva e atualizada para **${voiceName}**!`);
}

async function handleResumo(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  const session = activeSessions.get(interaction.guildId);
  if (!session) {
    await interaction.reply({
      content: 'Não há sessão ativa no momento.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();
  try {
    const summary = await session.generateSummary();
    await interaction.editReply(`📝 **Resumo até agora:**\n${summary}`.slice(0, 2000));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await interaction.editReply(`❌ Erro ao gerar resumo: ${msg}`);
  }
}

async function handleMemoria(interaction: ChatInputCommandInteraction): Promise<void> {
  const displayName =
    interaction.member instanceof GuildMember
      ? interaction.member.displayName
      : interaction.user.username;
  const memory = await memoryStore.load(interaction.user.id, displayName);
  await interaction.reply({
    content: formatMemoryForDiscord(memory),
    flags: MessageFlags.Ephemeral,
  });
}

async function handleLembrar(interaction: ChatInputCommandInteraction): Promise<void> {
  const fato = interaction.options.getString('fato', true).trim();
  const displayName =
    interaction.member instanceof GuildMember
      ? interaction.member.displayName
      : interaction.user.username;

  const updated = await memoryStore.addManualFact(interaction.user.id, displayName, fato);

  if (interaction.guildId) {
    const session = activeSessions.get(interaction.guildId);
    if (session && session.ownerUserId === interaction.user.id) {
      session.refreshMemory(updated);
    }
  }

  await interaction.reply({
    content: `🧠 Anotado na memória permanente: **${fato}**`,
    flags: MessageFlags.Ephemeral,
  });
}

async function handleGiria(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guildId) return;
  const session = activeSessions.get(interaction.guildId);
  if (!session) {
    await interaction.reply({
      content: 'Entre primeiro na call com `/meu-cumpadre` para eu te ensinar uma gíria tech por voz!',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  session.sendTextMessageToTutor(
    'Your friend wants to learn a real corporate/tech English slang expression right now. Pick ONE genuinely useful expression devs and tech teams use in Slack or standups (something you have not taught yet this call), explain it casually in 1-2 sentences with a realistic dev example, and challenge them to use it in a sentence of their own.'
  );

  await interaction.reply({
    content: '💼 Pedi pro Cumpadre soltar uma gíria real do mundo corporativo tech agora na voz!',
    flags: MessageFlags.Ephemeral,
  });
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`[Bot] Online como ${readyClient.user.tag}`);
  console.log('[Voice Dependencies]\n' + generateDependencyReport());
  try {
    await registerSlashCommands();
  } catch (err) {
    console.error('[Commands] Falha ao registrar slash commands:', err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    switch (interaction.commandName) {
      case 'meu-cumpadre':
        await handleEntrar(interaction);
        break;
      case 'sair':
        await handleSair(interaction);
        break;
      case 'tema':
        await handleTema(interaction);
        break;
      case 'nivel':
        await handleNivel(interaction);
        break;
      case 'voz':
        await handleVoz(interaction);
        break;
      case 'resumo':
        await handleResumo(interaction);
        break;
      case 'memoria':
        await handleMemoria(interaction);
        break;
      case 'lembrar':
        await handleLembrar(interaction);
        break;
      case 'giria':
        await handleGiria(interaction);
        break;
      default:
        break;
    }
  } catch (err) {
    console.error(`[Command:${interaction.commandName}] erro:`, err);
    const errorReply = '❌ Ocorreu um erro ao executar este comando.';
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(errorReply).catch(() => {});
    } else {
      await interaction.reply({ content: errorReply, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
});

// Auto-leave if the learner leaves the voice channel
client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  const session = activeSessions.get(oldState.guild.id);
  if (!session) return;

  if (oldState.id === session.ownerUserId && oldState.channelId === session.voiceChannelId) {
    if (newState.channelId !== session.voiceChannelId) {
      session.destroy('👋 Você saiu do canal de voz, então encerrei a sessão automaticamente.');
    }
  }
});

function shutdown(): void {
  console.log('\n[Bot] Encerrando sessões ativas...');
  for (const session of activeSessions.values()) {
    session.destroy();
  }
  client.destroy();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await client.login(config.discordToken);
