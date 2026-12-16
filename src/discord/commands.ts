import { SlashCommandBuilder, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';

export const PRESET_VOICES = [
  { name: 'Brio (Masculina 29a, estilo podcast West Coast)', value: 'en-us-brio' },
  { name: 'Achird (Masculina quente e descontraída)', value: 'Achird' },
  { name: 'Podcast Host (Masculina 31a, papo natural)', value: 'en-us-assistant-2' },
  { name: 'Gero (Masculina jovem 22a, casual)', value: 'en-us-gero' },
  { name: 'Callirrhoe (Feminina relaxada e casual)', value: 'Callirrhoe' },
  { name: 'West Coast Chill (Feminina tranquila)', value: 'en-us-assistant-8' },
  { name: 'Puck (Masculina expressiva)', value: 'Puck' },
  { name: 'Aoede (Feminina clássica)', value: 'Aoede' },
] as const;

export const slashCommands: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  new SlashCommandBuilder()
    .setName('meu-cumpadre')
    .setDescription('Entra na call para bater um papo casual em inglês com correções por voz')
    .addStringOption((opt) =>
      opt
        .setName('nivel')
        .setDescription('Seu nível atual de inglês (opcional, padrão: intermediário)')
        .setRequired(false)
        .addChoices(
          { name: 'Iniciante (A1-A2)', value: 'beginner' },
          { name: 'Intermediário (B1-B2)', value: 'intermediate' },
          { name: 'Avançado (C1-C2)', value: 'advanced' }
        )
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz do cumpadre (opcional)')
        .setRequired(false)
        .addChoices(...PRESET_VOICES)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('sair')
    .setDescription('Encerra a aula, sai da call e envia um resumo das correções no chat')
    .toJSON(),

  new SlashCommandBuilder()
    .setName('tema')
    .setDescription('Muda o tema da conversa sem sair da call')
    .addStringOption((opt) =>
      opt
        .setName('assunto')
        .setDescription('Novo tema (ex: restaurante, daily standup, aeroporto)')
        .setRequired(true)
        .setMaxLength(150)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('nivel')
    .setDescription('Altera o nível de dificuldade da conversa sem sair da call')
    .addStringOption((opt) =>
      opt
        .setName('valor')
        .setDescription('Nível desejado')
        .setRequired(true)
        .addChoices(
          { name: 'Iniciante (A1-A2)', value: 'beginner' },
          { name: 'Intermediário (B1-B2)', value: 'intermediate' },
          { name: 'Avançado (C1-C2)', value: 'advanced' }
        )
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('voz')
    .setDescription('Troca a voz do tutor na sessão atual')
    .addStringOption((opt) =>
      opt
        .setName('nome')
        .setDescription('Escolha uma voz')
        .setRequired(true)
        .addChoices(...PRESET_VOICES)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('resumo')
    .setDescription('Gera um resumo das correções e vocabulário da conversa até agora')
    .toJSON(),

  new SlashCommandBuilder()
    .setName('memoria')
    .setDescription('Mostra tudo que o Cumpadre lembra sobre você e suas conversas anteriores')
    .toJSON(),

  new SlashCommandBuilder()
    .setName('lembrar')
    .setDescription('Salva algo na memória persistente do Cumpadre (ex: classe no WoW, projeto atual)')
    .addStringOption((opt) =>
      opt
        .setName('fato')
        .setDescription('O que você quer que o Cumpadre lembre nas próximas calls')
        .setRequired(true)
        .setMaxLength(200)
    )
    .toJSON(),

  new SlashCommandBuilder()
    .setName('giria')
    .setDescription('O Cumpadre ensina na voz uma gíria real do mundo corporativo tech para você treinar')
    .toJSON(),
];
