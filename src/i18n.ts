// Every string the plugin shows or sends, in English, French, Korean and Traditional Chinese. The worker and the panel both read
// it, so it imports nothing: the panel loads modules without an extension, the worker with `.ts`.
import type { ItemStatus } from './protocol'

export type Language = 'en' | 'fr' | 'ko' | 'zh-TW'

type Host = {
  document?: unknown
  navigator?: { language?: string }
  process?: { env?: Record<string, string | undefined> }
}

/** The machine's language: the panel asks its page, the worker its runtime, then `LANG`. */
export function detectLanguage(): Language {
  const host = globalThis as Host
  let locale = ''
  if (host.document !== undefined) locale = host.navigator?.language ?? ''
  else {
    try {
      locale = Intl.DateTimeFormat().resolvedOptions().locale
    } catch {
      locale = ''
    }
    if (!locale || locale === 'und') locale = host.process?.env?.LANG ?? ''
  }
  return localeLanguage(locale)
}

export function localeLanguage(locale: string): Language {
  const parts = locale.toLowerCase().split(/[-_.@]/)
  const tag = parts[0]
  // Simplified Chinese has no strings here: only a Traditional script or region picks them
  if (tag === 'zh' && !parts.includes('hans') && parts.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part)))
    return 'zh-TW'
  return tag === 'ko' || tag === 'fr' ? tag : 'en'
}

let current: Language = detectLanguage()

export const language = (): Language => current

/** The language the person picked in the plugin's settings, or the machine's when they left it on auto. */
export function resolveLanguage(setting: unknown): Language {
  return setting === 'en' || setting === 'fr' || setting === 'ko' || setting === 'zh-TW' ? setting : detectLanguage()
}

/** Set from the plugin's Language setting, and by tests so they do not depend on the machine. */
export function setLanguage(next: Language): void {
  current = next
}

/** A day a relative word names, whatever language the bot wrote it in. */
export type RelativeDay = 'today' | 'tonight' | 'tomorrow' | 0 | 1 | 2 | 3 | 4 | 5 | 6

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

const enDate = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString('en-US', options)
const enShortDate = (at: number) => enDate(at, { month: 'short', day: 'numeric' })

const en = {
  locale: 'en-US',
  status: {
    needs_you: 'Needs you',
    in_progress: 'In progress',
    waiting: 'Waiting',
    planned: 'Planned',
    done: 'Done',
    canceled: 'Canceled'
  } as Record<ItemStatus | 'done' | 'canceled', string>,
  snoozedGroup: 'Snoozed',

  age: (count: number, unit: 'minute' | 'hour' | 'day') => `${count}${{ minute: 'm', hour: 'h', day: 'd' }[unit]}`,
  shortDate: enShortDate,
  dayLabel: (at: number) => enDate(at, { weekday: 'short', month: 'short', day: 'numeric' }),
  time: (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),

  deadlineOn: (_token: string, at: number) => enShortDate(at),
  overdueSince: (_token: string, at: number) => `Overdue since ${enShortDate(at)}`,
  dueToday: 'Today',
  relativeDay: (day: RelativeDay) =>
    typeof day === 'number'
      ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day]!
      : { today: 'Today', tonight: 'Tonight', tomorrow: 'Tomorrow' }[day],

  needYou: (count: number) => plural(count, '1 item needs you', `${count} items need you`),
  acrossBots: (count: number) => ` across ${count} bots`,
  forBot: (bot: string, text: string) => `${bot}: ${text}`,
  oldestFor: (age: string) => `Oldest one waiting for ${age}.`,
  oldestSince: (date: string) => `Oldest one waiting since ${date}.`,
  waitsOn: (note: string) => `Waiting on: ${note}`,
  more: (hidden: number) => `Show ${hidden} more`,
  pr: {
    failing: 'checks failing',
    running: 'checks running',
    passed: 'checks passed',
    open: 'open',
    draft: 'draft',
    merged: 'merged',
    closed: 'closed'
  },
  snooze: {
    tomorrow: 'tomorrow',
    monday: 'Monday',
    week: 'in a week',
    name: (day: number) => `Snooze until ${enDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}, 9 AM`,
    when: (day: number) => `${enDate(day, { weekday: 'short', month: 'short', day: 'numeric' })}, 9 AM`
  },

  cutAt: (count: number) => `cut off at ${count} items`,
  answerBody: (number: number, title: string, answers: readonly { question: string; reply: string }[]) =>
    [
      `Answer from your owner to item ${number} "${title}", sent from the Bot Inbox panel.`,
      '',
      ...answers.map((answer) =>
        answers.length > 1
          ? `- ${answer.question}\n  Answer: ${answer.reply}`
          : `Question: ${answer.question}\nAnswer: ${answer.reply}`
      ),
      '',
      `Carry on accordingly, then reply in this chat or update item ${number} with orca bot item comment or set.`
    ].join('\n'),
  answerSubject: (number: number) => `Your answer to item ${number}`,
  pickAnAnswer: 'Pick or write an answer',
  noLongerNeedsYou: 'This item no longer needs your answer',
  questionChanged: (bot: string) => `Nothing was sent: ${bot} has changed its question. Answer the new one.`,
  alreadyAnswered: (bot: string) => `You already answered; ${bot} has not read it yet`,
  noChatToOpen: (bot: string) =>
    `Orca could open neither this chat nor ${bot}'s Home Chat. Open ${bot} from Orca's sidebar.`,
  chatSlow: 'Orca is taking too long to open this chat. It may still show up; if not, try again.',
  computerUnknown: (bot: string) =>
    `The panel did not say which computer ${bot} is on, so nothing was read or sent. Close it and open it again.`,
  notSentTo: (bot: string, server: string, cause: string) =>
    `Nothing was sent: the item could not be read on ${server}, the computer ${bot} is on (${cause}).`,
  readingYourAnswer: (bot: string, time: string) => `${bot} to read your answer, sent at ${time}`,
  unreadable: (bots: readonly string[]) =>
    bots.length === 1 ? `${bots[0]} unreadable` : `${bots.length} bots unreadable`,
  tooltipNothing: (missing: string) => `Bot Inbox: nothing needs you${missing}`,
  tooltipWaiting: (cards: string, bots: string, missing: string) => `Bot Inbox: ${cards}${bots}${missing}`,
  tooltipFailed: (reason: string) => `Bot Inbox: could not read the bots (${reason})`,
  notifyOne: (bot: string) => `${bot} needs you`,
  notifyMany: (count: number) => `${count} new items need you`,

  fields: { title: 'title', description: 'description', doneMeans: 'done criteria', status: 'status' } as Record<
    string,
    string
  >,
  movedAfterAnswer: (to: string) => `Moved to ${to} after your answer`,
  moved: (to: string) => `Moved to ${to}`,
  created: 'Item created',
  editedFields: (fields: string) => `Edited: ${fields}`,
  edited: 'Edited',

  panel: {
    title: 'Bot Inbox',
    filterByBot: 'Filter by bot or group',
    all: 'All',
    botTitle: (bot: string, needsYou: number, open: number) =>
      `${bot}: ${needsYou ? `${needsYou} ${plural(needsYou, 'needs', 'need')} you, ` : ''}${open} open`,
    botLabel: (bot: string, needsYou: number) =>
      `${bot}${needsYou ? `, ${needsYou} ${plural(needsYou, 'needs', 'need')} you` : ''}`,
    groupTitle: (group: string, members: readonly string[], needsYou: number, open: number) =>
      `${group} · ${members.join(', ')}\n${needsYou ? `${needsYou} ${plural(needsYou, 'needs', 'need')} you, ` : ''}${open} open`,
    groupLabel: (group: string, members: readonly string[], needsYou: number) =>
      `${group}, group of ${members.join(', ')}${needsYou ? `, ${needsYou} ${plural(needsYou, 'needs', 'need')} you` : ''}`,
    inGroup: (bot: string, group: string) => `${bot} in ${group}`,
    openGroupChat: (group: string) => `Open the ${group} conversation`,
    linkedPrs: 'Linked pull requests',
    prsHead: 'Pull requests',
    prsIn: (repo: string) => `Pull requests · ${repo}`,
    prNumber: (number: number) => `PR #${number}`,
    prNotRead: 'not read yet',
    morePrs: (count: number) => `${count} more pull request${count > 1 ? 's' : ''}`,
    openPr: (ref: string, state: string | null) => `Open pull request ${ref} on GitHub${state ? `, ${state}` : ''}`,
    snoozedBringBack: (day: string) => `Snoozed until ${day} · Bring back`,
    snoozedInOrca: (day: string) => `Snoozed in Orca until ${day}`,
    snoozedUntil: (day: string) => `Snoozed until ${day}`,
    snooze: 'Snooze',
    snoozeMenu: 'Snooze the item until',
    waitLine: {
      needsYou: 'needs your answer',
      answered: 'has your answer, not read yet',
      waiting: 'is waiting',
      working: 'is working on it',
      planned: 'has it planned'
    },
    notSent: 'The answer was not sent',
    send: (reply: string | null) => (reply ? `Send "${reply}"` : 'Send answer'),
    sending: 'Sending…',
    openChatOf: (bot: string) => `Open ${bot}'s chat`,
    openChat: 'Open chat',
    image: (at: number, count: number) => (count > 1 ? `Image ${at} of ${count}` : 'Image'),
    withImages: (count: number) => `${count} ${plural(count, 'image', 'images')} with the question`,
    enlarge: (image: string) => `Enlarge: ${image}`,
    imageUnread: 'Not readable here',
    imagesInChat: (hidden: number, count: number) =>
      hidden === count
        ? `${count} ${plural(count, 'image', 'images')}, visible only in the chat.`
        : `${hidden} of ${count} images visible only in the chat.`,
    moreImages: (count: number) => `Show ${count} more ${plural(count, 'image', 'images')}`,
    previousImage: 'Previous image',
    nextImage: 'Next image',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fitImage: (percent: string) => `Fit to panel, now ${percent}`,
    closeImage: 'Close the image',
    sentTo: (bot: string) => `Sent to ${bot}, who picks the item back up.`,
    loadingItem: 'Loading the item',
    unreadableContent: (reason: string) => `Could not read the item: ${reason}`,
    botAsks: 'What the bot asks you',
    itemStands: 'Where the item stands',
    suggested: 'Suggested answers',
    recommended: 'Suggested',
    moreReplies: (count: number) => `+ ${count} more ${plural(count, 'answer', 'answers')} in the chat`,
    ownAnswer: 'Other: your own answer',
    yourAnswer: 'Your answer',
    writeOwn: 'Other…',
    write: 'Write your answer…',
    freeAnswer: 'Free answer, in the chat',
    moreQuestions: (count: number) => `+ ${count} more ${plural(count, 'question', 'questions')} in the chat`,
    showLess: 'Show less',
    readMore: 'Read more',
    details: 'Details',
    history: 'History',
    older: (count: number) => `Show ${count} older`,
    you: 'You',
    newSince: 'New since your last visit',
    newPrefix: 'New, ',
    prOf: (ref: string, label: string) => `${ref}: ${label}`,
    undoTitle: (reply: string) => `Undo sending "${reply}" (4s)`,
    undoLabel: (reply: string) => `Undo sending ${reply}`,
    undo: 'Undo',
    change: 'Change',
    answersLeave: 'Your answers leave in a few seconds',
    severalAllowed: 'You can pick several',
    next: 'Next',
    sendAnswers: 'Send answers',
    sendNow: 'Send now',
    sendAgain: 'Send again',
    answeredMark: '(answered)',
    answerLeaves: (reply: string) => `"${reply}" leaves in a few seconds`,
    sendingNow: 'Sending',
    sentShort: (bot: string) => `Sent to ${bot}`,
    replyTip: (reply: string, bot: string) => `Reply "${reply}" to ${bot}`,
    replyLabel: (reply: string, bot: string) => `Reply ${reply} to ${bot}`,
    snoozeTomorrowKey: 'Snooze until tomorrow, 9 AM (R)',
    snoozeTomorrow: 'Snooze until tomorrow, 9 AM',
    quickSent: (reply: string, bot: string, number: number, group: string) =>
      `"${reply}" sent to ${bot}. Item ${number} moves to ${group}.`,
    chatNotOpened: 'The chat could not be opened',
    linkCancelled: 'Not opened. When Orca asks, choose Open; tick Always allow so it stops asking for this site.',
    linkNotOpened: 'Not opened: Orca could not ask you to confirm.',
    refresh: 'Refresh',
    readFailed: 'The items could not be read.',
    reading: 'Reading the items…',
    cannotRead: 'Could not read',
    nothingFor: (bot: string) => `${bot}: nothing needs you`,
    nothing: 'Nothing needs you',
    unread: (count: number) => `${count} unread`,
    carryOn: 'The bots carry on; their next request lands here.',
    partial: 'Some bots could not be read',
    failure: (bot: string, reason: string) => `${bot}: ${reason}`,
    refreshFailed: 'Last refresh failed',
    noneFiltered: 'No items for this filter',
    pickOther: 'Pick another bot.',
    keysTitle: 'Keyboard shortcuts',
    keys: {
      move: 'next, previous item',
      send: 'send the recommended answer',
      pick: 'answer the open question, or tick its replies',
      fold: 'expand, collapse',
      snooze: 'snooze until tomorrow, 9 AM',
      chat: "open the bot's chat",
      help: 'show or hide this help'
    }
  }
}

export type Strings = typeof en

const frDate = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString('fr-FR', options)

const FRENCH_MONTH =
  /janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre/iu

const frShortDate = (at: number) => frDate(at, { day: '2-digit', month: '2-digit' })
/** A date the bot wrote in French is shown as written; one written in English as a French day. */
const frToken = (token: string, at: number) =>
  /\p{L}/u.test(token) && !FRENCH_MONTH.test(token) ? frShortDate(at) : token

const fr: Strings = {
  locale: 'fr-FR',
  status: {
    needs_you: 'Besoin de toi',
    in_progress: 'En cours',
    waiting: 'En attente',
    planned: 'Prévu',
    done: 'Terminée',
    canceled: 'Annulée'
  },
  snoozedGroup: 'Reportées',

  age: (count, unit) => `${count} ${{ minute: 'min', hour: 'h', day: 'j' }[unit]}`,
  shortDate: frShortDate,
  dayLabel: (at) => frDate(at, { weekday: 'short', day: '2-digit', month: '2-digit' }),
  time: (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),

  deadlineOn: (token, at) => `Le ${frToken(token, at)}`,
  overdueSince: (token, at) => `Dépassée le ${frToken(token, at)}`,
  dueToday: "Aujourd'hui",
  relativeDay: (day) =>
    typeof day === 'number'
      ? ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'][day]!
      : { today: "Aujourd'hui", tonight: 'Ce soir', tomorrow: 'Demain' }[day],

  needYou: (count) => plural(count, "1 carte t'attend", `${count} cartes t'attendent`),
  acrossBots: (count) => ` chez ${count} bots`,
  forBot: (bot, text) => `${bot} : ${text}`,
  oldestFor: (age) => `La plus ancienne depuis ${age}.`,
  oldestSince: (date) => `La plus ancienne depuis le ${date}.`,
  waitsOn: (note) => `Attend : ${note}`,
  more: (hidden) => (hidden === 1 ? "Voir l'autre carte" : `Voir les ${hidden} autres`),
  pr: {
    failing: 'checks en échec',
    running: 'checks en cours',
    passed: 'checks OK',
    open: 'ouverte',
    draft: 'brouillon',
    merged: 'mergée',
    closed: 'fermée'
  },
  snooze: {
    tomorrow: 'demain',
    monday: 'lundi',
    week: 'dans une semaine',
    name: (day) => `Reporter à ${frDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}, 9 h`,
    when: (day) => `${frDate(day, { weekday: 'short', day: 'numeric', month: 'short' })}, 9 h`
  },

  cutAt: (count) => `coupé à ${count} cartes`,
  answerBody: (number, title, answers) =>
    [
      `Réponse de ton propriétaire à la carte ${number} « ${title} », envoyée depuis le panneau Bot Inbox.`,
      '',
      ...answers.map((answer) =>
        answers.length > 1
          ? `- ${answer.question}\n  Réponse : ${answer.reply}`
          : `Question : ${answer.question}\nRéponse : ${answer.reply}`
      ),
      '',
      `Continue en conséquence, puis réponds dans ce chat ou mets la carte ${number} à jour avec orca bot item comment ou set.`
    ].join('\n'),
  answerSubject: (number) => `Ta réponse à la carte ${number}`,
  pickAnAnswer: 'Choisis ou écris une réponse',
  noLongerNeedsYou: "La carte n'attend plus ta réponse",
  questionChanged: (bot) => `Rien n'a été envoyé : ${bot} a changé sa question. Réponds à la nouvelle.`,
  alreadyAnswered: (bot) => `Tu as déjà répondu ; ${bot} ne l'a pas encore lu`,
  noChatToOpen: (bot) =>
    `Orca n'a pu ouvrir ni ce chat ni le Home Chat de ${bot}. Ouvre ${bot} depuis la barre latérale d'Orca.`,
  chatSlow: "Orca met trop de temps à ouvrir ce chat. Il peut encore s'afficher ; sinon, réessaie.",
  computerUnknown: (bot) =>
    `Le panneau n'a pas dit sur quel ordinateur se trouve ${bot} : rien n'a été lu ni envoyé. Ferme-le puis rouvre-le.`,
  notSentTo: (bot, server, cause) =>
    `Rien n'a été envoyé : impossible de lire la carte sur ${server}, l'ordinateur de ${bot} (${cause}).`,
  readingYourAnswer: (bot, time) => `que ${bot} lise ta réponse, envoyée à ${time}`,
  unreadable: (bots) => (bots.length === 1 ? `${bots[0]} illisible` : `${bots.length} bots illisibles`),
  tooltipNothing: (missing) => `Bot Inbox : rien ne t'attend${missing}`,
  tooltipWaiting: (cards, bots, missing) => `Bot Inbox : ${cards}${bots}${missing}`,
  tooltipFailed: (reason) => `Bot Inbox : lecture impossible (${reason})`,
  notifyOne: (bot) => `${bot} a besoin de toi`,
  notifyMany: (count) => `${count} nouvelles cartes t'attendent`,

  fields: { title: 'titre', description: 'description', doneMeans: 'critère de fin', status: 'statut' },
  movedAfterAnswer: (to) => `Passée en ${to} après ta réponse`,
  moved: (to) => `Passée en ${to}`,
  created: 'Carte créée',
  editedFields: (fields) => `Modifiée : ${fields}`,
  edited: 'Modifiée',

  panel: {
    title: 'Bot Inbox',
    filterByBot: 'Filtrer par bot ou groupe',
    all: 'Tous',
    botTitle: (bot, needsYou, open) => `${bot} : ${needsYou ? `${needsYou} t'attendent, ` : ''}${open} ouvertes`,
    botLabel: (bot, needsYou) => `${bot}${needsYou ? `, ${needsYou} t'attendent` : ''}`,
    groupTitle: (group, members, needsYou, open) =>
      `${group} · ${members.join(', ')}\n${needsYou ? `${needsYou} t'attendent, ` : ''}${open} ouvertes`,
    groupLabel: (group, members, needsYou) =>
      `${group}, groupe de ${members.join(', ')}${needsYou ? `, ${needsYou} t'attendent` : ''}`,
    inGroup: (bot, group) => `${bot} dans ${group}`,
    openGroupChat: (group) => `Ouvrir la conversation de ${group}`,
    linkedPrs: 'Pull requests liées',
    prsHead: 'Pull requests',
    prsIn: (repo) => `Pull requests · ${repo}`,
    prNumber: (number) => `PR #${number}`,
    prNotRead: 'pas encore lue',
    morePrs: (count) => `${count} autre${count > 1 ? 's' : ''} PR`,
    openPr: (ref, state) => `Ouvrir sur GitHub la PR ${ref}${state ? `, ${state}` : ''}`,
    snoozedBringBack: (day) => `Reportée au ${day} · Remettre`,
    snoozedInOrca: (day) => `Reportée dans Orca au ${day}`,
    snoozedUntil: (day) => `Reportée au ${day}`,
    snooze: 'Reporter',
    snoozeMenu: "Reporter la carte jusqu'à",
    waitLine: {
      needsYou: 'attend ta réponse',
      answered: 'a ta réponse, pas encore lue',
      waiting: 'attend',
      working: 'y travaille',
      planned: "l'a prévue"
    },
    notSent: "La réponse n'est pas partie",
    send: (reply) => `Envoyer ${reply ? `« ${reply} »` : 'la réponse'}`,
    sending: 'Envoi…',
    openChatOf: (bot) => `Ouvrir le chat de ${bot}`,
    openChat: 'Ouvrir le chat',
    image: (at, count) => (count > 1 ? `Image ${at} sur ${count}` : 'Image'),
    withImages: (count) => `${count} ${plural(count, 'image', 'images')} avec la question`,
    enlarge: (image) => `Agrandir : ${image}`,
    imageUnread: 'Illisible ici',
    imagesInChat: (hidden, count) =>
      hidden === count
        ? `${count} ${plural(count, 'image', 'images')}, à voir dans le chat.`
        : `${hidden} ${plural(hidden, 'image', 'images')} sur ${count} à voir dans le chat.`,
    moreImages: (count) => `Voir ${count} ${plural(count, 'autre image', 'autres images')}`,
    previousImage: 'Image précédente',
    nextImage: 'Image suivante',
    zoomIn: 'Zoom avant',
    zoomOut: 'Zoom arrière',
    fitImage: (percent) => `Ajuster au panneau, à ${percent} maintenant`,
    closeImage: "Fermer l'image",
    sentTo: (bot) => `Envoyée à ${bot}, qui reprend la carte.`,
    loadingItem: 'Lecture de la carte',
    unreadableContent: (reason) => `Contenu illisible : ${reason}`,
    botAsks: 'Ce que le bot te demande',
    itemStands: 'Où en est la carte',
    suggested: 'Réponses proposées',
    recommended: 'Suggérée',
    moreReplies: (count) => `+ ${count} autres réponses dans le chat`,
    ownAnswer: 'Autre : ta propre réponse',
    yourAnswer: 'Ta réponse',
    writeOwn: 'Autre…',
    write: 'Écris ta réponse…',
    freeAnswer: 'Réponse libre, dans le chat',
    moreQuestions: (count) => `+ ${count} autres questions dans le chat`,
    showLess: 'Réduire',
    readMore: 'Lire la suite',
    details: 'Détail',
    history: 'Historique',
    older: (count) => `Voir les ${count} plus anciens`,
    you: 'Toi',
    newSince: 'Nouvelle depuis ton passage',
    newPrefix: 'Nouvelle, ',
    prOf: (ref, label) => `${ref} : ${label}`,
    undoTitle: (reply) => `Annuler l'envoi de « ${reply} » (4 s)`,
    undoLabel: (reply) => `Annuler l'envoi de ${reply}`,
    undo: 'Annuler',
    change: 'Changer',
    answersLeave: 'Tes réponses partent dans quelques secondes',
    severalAllowed: 'Plusieurs choix possibles',
    next: 'Suivant',
    sendAnswers: 'Envoyer les réponses',
    sendNow: 'Envoyer maintenant',
    sendAgain: 'Renvoyer',
    answeredMark: '(répondu)',
    answerLeaves: (reply) => `« ${reply} » part dans quelques secondes`,
    sendingNow: 'Envoi en cours',
    sentShort: (bot) => `Envoyée à ${bot}`,
    replyTip: (reply, bot) => `Répondre « ${reply} » à ${bot}`,
    replyLabel: (reply, bot) => `Répondre ${reply} à ${bot}`,
    snoozeTomorrowKey: 'Reporter à demain, 9 h (R)',
    snoozeTomorrow: 'Reporter à demain, 9 h',
    quickSent: (reply, bot, number, group) => `« ${reply} » envoyé à ${bot}. La carte ${number} passe ${group}.`,
    chatNotOpened: "Le chat n'a pas pu être ouvert",
    linkCancelled:
      "Lien non ouvert. Quand Orca pose la question, choisis Ouvrir ; coche Toujours autoriser pour qu'il ne la pose plus pour ce site.",
    linkNotOpened: "Lien non ouvert : Orca n'a pas pu te demander ton accord.",
    refresh: 'Rafraîchir',
    readFailed: "Les cartes n'ont pas pu être lues.",
    reading: 'Lecture des cartes…',
    cannotRead: 'Lecture impossible',
    nothingFor: (bot) => `${bot} : rien ne t'attend`,
    nothing: "Rien ne t'attend",
    unread: (count) => (count === 1 ? '1 non lue' : `${count} non lues`),
    carryOn: 'Les bots continuent ; leur prochaine demande arrive ici.',
    partial: 'Lecture incomplète',
    failure: (bot, reason) => `${bot} : ${reason}`,
    refreshFailed: 'Dernier rafraîchissement en échec',
    noneFiltered: 'Aucune carte pour ce filtre',
    pickOther: 'Choisis un autre bot ou un autre projet.',
    keysTitle: 'Raccourcis clavier',
    keys: {
      move: 'carte suivante, précédente',
      send: 'envoyer la réponse conseillée',
      pick: 'répondre à la question ouverte, ou cocher ses réponses',
      fold: 'déplier, replier',
      snooze: 'reporter à demain, 9 h',
      chat: 'ouvrir le chat du bot',
      help: 'afficher ou masquer cette aide'
    }
  }
}

const koDate = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString('ko-KR', options)
const koShortDate = (at: number) => koDate(at, { month: 'long', day: 'numeric' })
const koDay = (at: number) => koDate(at, { month: 'long', day: 'numeric', weekday: 'short' })

const ko: Strings = {
  locale: 'ko-KR',
  status: {
    needs_you: '답변 필요',
    in_progress: '진행 중',
    waiting: '대기 중',
    planned: '예정',
    done: '완료',
    canceled: '취소됨'
  },
  snoozedGroup: '나중에 보기',

  age: (count, unit) => `${count}${{ minute: '분', hour: '시간', day: '일' }[unit]}`,
  shortDate: koShortDate,
  dayLabel: koDay,
  time: (at) => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }),

  deadlineOn: (_token, at) => koShortDate(at),
  overdueSince: (_token, at) => `${koShortDate(at)} 기한 지남`,
  dueToday: '오늘',
  relativeDay: (day) =>
    typeof day === 'number'
      ? ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'][day]!
      : { today: '오늘', tonight: '오늘 밤', tomorrow: '내일' }[day],

  needYou: (count) => `답변이 필요한 항목 ${count}개`,
  acrossBots: (count) => ` · 봇 ${count}개`,
  forBot: (bot, text) => `${bot} · ${text}`,
  oldestFor: (age) => `가장 오래 기다린 항목은 ${age}째 대기 중입니다.`,
  oldestSince: (date) => `가장 오래된 항목은 ${date}부터 대기 중입니다.`,
  waitsOn: (note) => `기다리는 내용: ${note}`,
  more: (hidden) => `${hidden}개 더 보기`,
  pr: {
    failing: '검사 실패',
    running: '검사 중',
    passed: '검사 통과',
    open: '열림',
    draft: '초안',
    merged: '병합됨',
    closed: '닫힘'
  },
  snooze: {
    tomorrow: '내일',
    monday: '월요일',
    week: '일주일 뒤',
    name: (day) => `${koDay(day)} 오전 9시까지 미루기`,
    when: (day) => `${koDay(day)} 오전 9시`
  },

  cutAt: (count) => `${count}개까지만 표시`,
  answerBody: (number, title, answers) =>
    [
      `항목 ${number} 「${title}」에 대한 소유자의 답변입니다. 봇 받은편지함 패널에서 보냈습니다.`,
      '',
      ...answers.map((answer) =>
        answers.length > 1
          ? `- ${answer.question}\n  답변: ${answer.reply}`
          : `질문: ${answer.question}\n답변: ${answer.reply}`
      ),
      '',
      `답변에 따라 진행한 뒤 이 채팅에 회신하거나 orca bot item comment 또는 set 명령으로 ${number}번 항목을 업데이트하세요.`
    ].join('\n'),
  answerSubject: (number) => `항목 ${number}에 대한 답변`,
  pickAnAnswer: '답변을 선택하거나 입력하세요.',
  noLongerNeedsYou: '이 항목에는 더 이상 답변이 필요하지 않습니다.',
  questionChanged: (bot) => `답변을 보내지 않았습니다. ${bot}의 질문이 바뀌었습니다. 새 질문에 답하세요.`,
  alreadyAnswered: (bot) => `이미 답변을 보냈습니다. 아직 ${bot}에서 읽지 않았습니다.`,
  noChatToOpen: (bot) =>
    `Orca에서 이 채팅도 ${bot}의 Home Chat도 열지 못했습니다. Orca 사이드바에서 ${bot}을(를) 여세요.`,
  chatSlow: 'Orca에서 채팅을 여는 데 시간이 너무 오래 걸립니다. 곧 열릴 수도 있으니, 열리지 않으면 다시 시도하세요.',
  computerUnknown: (bot) =>
    `패널에서 ${bot} 봇이 어느 컴퓨터에 있는지 알려 주지 않아 아무것도 읽거나 보내지 않았습니다. 패널을 닫았다가 다시 여세요.`,
  notSentTo: (bot, server, cause) =>
    `답변을 보내지 않았습니다. ${bot} 봇이 있는 컴퓨터 ${server}에서 항목을 읽지 못했습니다 (${cause}).`,
  readingYourAnswer: (bot, time) => `${bot}의 내 답변 확인 (${time} 전송)`,
  unreadable: (bots) => (bots.length === 1 ? `읽지 못한 봇: ${bots[0]}` : `읽지 못한 봇 ${bots.length}개`),
  tooltipNothing: (missing) => `봇 받은편지함 · 답변할 항목 없음${missing}`,
  tooltipWaiting: (cards, bots, missing) => `봇 받은편지함 · ${cards}${bots}${missing}`,
  tooltipFailed: (reason) => `봇 받은편지함 · 봇을 읽지 못했습니다 (${reason})`,
  notifyOne: (bot) => `${bot}에게 답변이 필요합니다`,
  notifyMany: (count) => `답변할 새 항목 ${count}개`,

  fields: { title: '제목', description: '설명', doneMeans: '완료 기준', status: '상태' },
  movedAfterAnswer: (to) => `답변 후 상태 변경 · ${to}`,
  moved: (to) => `상태 변경 · ${to}`,
  created: '항목 생성',
  editedFields: (fields) => `수정한 필드: ${fields}`,
  edited: '수정됨',

  panel: {
    title: '봇 받은편지함',
    filterByBot: '봇 또는 그룹으로 필터링',
    all: '전체',
    botTitle: (bot, needsYou, open) => `${bot} · ${needsYou ? `답변 필요 ${needsYou}개 · ` : ''}열린 항목 ${open}개`,
    botLabel: (bot, needsYou) => `${bot}${needsYou ? ` · 답변 필요 ${needsYou}개` : ''}`,
    groupTitle: (group, members, needsYou, open) =>
      `${group} · ${members.join(', ')}\n${needsYou ? `답변 필요 ${needsYou}개 · ` : ''}열린 항목 ${open}개`,
    groupLabel: (group, members, needsYou) =>
      `${group} 그룹: ${members.join(', ')}${needsYou ? ` · 답변 필요 ${needsYou}개` : ''}`,
    inGroup: (bot, group) => `${bot} (${group})`,
    openGroupChat: (group) => `${group} 그룹 대화 열기`,
    linkedPrs: '연결된 풀 리퀘스트',
    prsHead: '풀 리퀘스트',
    prsIn: (repo) => `풀 리퀘스트 · ${repo}`,
    prNumber: (number) => `PR #${number}`,
    prNotRead: '아직 읽지 않음',
    morePrs: (count) => `풀 리퀘스트 ${count}개 더`,
    openPr: (ref, state) => `GitHub에서 ${ref} 열기${state ? ` · ${state}` : ''}`,
    snoozedBringBack: (day) => `${day}까지 미룸 · 지금 보기`,
    snoozedInOrca: (day) => `Orca에서 ${day}까지 미룸`,
    snoozedUntil: (day) => `${day}까지 미룸`,
    snooze: '미루기',
    snoozeMenu: '다시 표시할 시간',
    waitLine: {
      needsYou: '답변 필요',
      answered: '내 답변을 아직 읽지 않음',
      waiting: '대기 중',
      working: '작업 중',
      planned: '작업 예정'
    },
    notSent: '답변을 보내지 못했습니다.',
    send: (reply) => (reply ? `「${reply}」 보내기` : '답변 보내기'),
    sending: '전송 중…',
    openChatOf: (bot) => `${bot} 채팅 열기`,
    openChat: '채팅 열기',
    image: (at, count) => (count > 1 ? `이미지 ${at}/${count}` : '이미지'),
    withImages: (count) => `질문에 이미지 ${count}개 첨부됨`,
    enlarge: (image) => `확대: ${image}`,
    imageUnread: '여기서 볼 수 없음',
    imagesInChat: (hidden, count) =>
      hidden === count
        ? `이미지 ${count}개는 채팅에서만 볼 수 있습니다.`
        : `이미지 ${count}개 중 ${hidden}개는 채팅에서만 볼 수 있습니다.`,
    moreImages: (count) => `이미지 ${count}개 더 보기`,
    previousImage: '이전 이미지',
    nextImage: '다음 이미지',
    zoomIn: '확대',
    zoomOut: '축소',
    fitImage: (percent) => `패널에 맞추기, 현재 ${percent}`,
    closeImage: '이미지 닫기',
    sentTo: (bot) => `${bot}에게 답변을 보냈습니다. 봇이 항목을 이어서 처리합니다.`,
    loadingItem: '항목 읽는 중',
    unreadableContent: (reason) => `항목을 읽지 못했습니다 · ${reason}`,
    botAsks: '봇의 질문',
    itemStands: '항목 현황',
    suggested: '제안된 답변',
    recommended: '추천',
    moreReplies: (count) => `채팅에 답변 ${count}개 더 있음`,
    ownAnswer: '기타: 직접 입력',
    yourAnswer: '내 답변',
    writeOwn: '기타…',
    write: '답변을 입력하세요…',
    freeAnswer: '채팅에서 자유롭게 답변하세요.',
    moreQuestions: (count) => `채팅에 질문 ${count}개 더 있음`,
    showLess: '접기',
    readMore: '더 읽기',
    details: '세부 정보',
    history: '기록',
    older: (count) => `이전 기록 ${count}개 보기`,
    you: '나',
    newSince: '지난 방문 이후 새 요청',
    newPrefix: '새 항목, ',
    prOf: (ref, label) => `${ref} · ${label}`,
    undoTitle: (reply) => `「${reply}」 전송 취소 (4초)`,
    undoLabel: (reply) => `「${reply}」 전송 취소`,
    undo: '취소',
    change: '바꾸기',
    answersLeave: '몇 초 뒤 답변이 전송됩니다.',
    severalAllowed: '여러 개를 고를 수 있습니다.',
    next: '다음',
    sendAnswers: '답변 모두 보내기',
    sendNow: '지금 보내기',
    sendAgain: '다시 보내기',
    answeredMark: '(답변함)',
    answerLeaves: (reply) => `「${reply}」 답변이 몇 초 뒤 전송됩니다.`,
    sendingNow: '전송 중',
    sentShort: (bot) => `${bot}에게 전송됨`,
    replyTip: (reply, bot) => `${bot}에게 「${reply}」 답장하기`,
    replyLabel: (reply, bot) => `${bot}에게 「${reply}」 답장하기`,
    snoozeTomorrowKey: '내일 오전 9시까지 미루기 (R)',
    snoozeTomorrow: '내일 오전 9시까지 미루기',
    quickSent: (reply, bot, number, group) =>
      `${bot}에게 「${reply}」 답변을 보냈습니다. ${number}번 항목이 「${group}」 상태로 이동합니다.`,
    chatNotOpened: '채팅을 열지 못했습니다.',
    linkCancelled:
      '링크를 열지 않았습니다. Orca가 물으면 열기를 선택하세요. 항상 허용을 선택하면 이 사이트는 더 이상 묻지 않습니다.',
    linkNotOpened: '링크를 열지 못했습니다. Orca가 확인을 요청할 수 없었습니다.',
    refresh: '새로 고침',
    readFailed: '항목을 읽지 못했습니다.',
    reading: '항목을 읽는 중…',
    cannotRead: '읽기 실패',
    nothingFor: (bot) => `${bot}에 답변할 항목이 없습니다`,
    nothing: '답변할 항목이 없습니다',
    unread: (count) => `읽지 않음 ${count}개`,
    carryOn: '봇이 다음 요청을 보내면 여기에 표시됩니다.',
    partial: '일부 봇을 읽지 못했습니다.',
    failure: (bot, reason) => `${bot} · ${reason}`,
    refreshFailed: '최근 갱신 실패',
    noneFiltered: '필터에 맞는 항목이 없습니다',
    pickOther: '다른 봇을 선택하세요.',
    keysTitle: '키보드 단축키',
    keys: {
      move: '다음 또는 이전 항목',
      send: '추천 답변 보내기',
      pick: '열린 질문에 답하거나 답변 선택하기',
      fold: '펼치기 또는 접기',
      snooze: '내일 오전 9시까지 미루기',
      chat: '봇 채팅 열기',
      help: '도움말 표시 또는 숨기기'
    }
  }
}

const zhDate = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString('zh-TW', options)
const zhShortDate = (at: number) => zhDate(at, { month: 'numeric', day: 'numeric' })
const zhDay = (at: number) => zhDate(at, { month: 'numeric', day: 'numeric', weekday: 'short' })

const zhTW: Strings = {
  locale: 'zh-TW',
  status: {
    needs_you: '等你回答',
    in_progress: '進行中',
    waiting: '等待中',
    planned: '還沒開始',
    done: '完成',
    canceled: '已取消'
  },
  snoozedGroup: '晚點再看',

  age: (count, unit) => `${count} ${{ minute: '分', hour: '小時', day: '天' }[unit]}`,
  shortDate: zhShortDate,
  dayLabel: zhDay,
  time: (at) => new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }),

  deadlineOn: (_token, at) => `${zhShortDate(at)} 到期`,
  overdueSince: (_token, at) => `${zhShortDate(at)} 已過期`,
  dueToday: '今天',
  relativeDay: (day) =>
    typeof day === 'number'
      ? ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][day]!
      : { today: '今天', tonight: '今晚', tomorrow: '明天' }[day],

  needYou: (count) => `${count} 件事等你回答`,
  acrossBots: (count) => `，來自 ${count} 個 bot`,
  forBot: (bot, text) => `${bot}：${text}`,
  oldestFor: (age) => `最久的已經等了 ${age}。`,
  oldestSince: (date) => `最久的從 ${date} 等到現在。`,
  waitsOn: (note) => `在等：${note}`,
  more: (hidden) => `再看 ${hidden} 件`,
  pr: {
    failing: '檢查沒過',
    running: '檢查中',
    passed: '檢查通過',
    open: '開啟中',
    draft: '草稿',
    merged: '已合併',
    closed: '已關閉'
  },
  snooze: {
    tomorrow: '明天',
    monday: '下週一',
    week: '一週後',
    name: (day) => `延到 ${zhDay(day)} 早上 9 點`,
    when: (day) => `${zhDay(day)} 早上 9 點`
  },

  cutAt: (count) => `只顯示前 ${count} 件`,
  answerBody: (number, title, answers) =>
    [
      `你的擁有者從 Bot Inbox 面板回答了項目 ${number}「${title}」。`,
      '',
      ...answers.map((answer) =>
        answers.length > 1
          ? `- ${answer.question}\n  回答：${answer.reply}`
          : `問題：${answer.question}\n回答：${answer.reply}`
      ),
      '',
      `照這個回答繼續做，然後在這個對話回覆，或用 orca bot item comment 或 set 更新項目 ${number}。`
    ].join('\n'),
  answerSubject: (number) => `你的擁有者回答了項目 ${number}`,
  pickAnAnswer: '請選一個或寫下回答',
  noLongerNeedsYou: '這件事已經不需要你回答',
  questionChanged: (bot) => `沒有送出：${bot} 換了問題，請回答新的問題。`,
  alreadyAnswered: (bot) => `你已經回答過，${bot} 還沒讀到`,
  noChatToOpen: (bot) => `Orca 打不開這個對話，也打不開 ${bot} 的 Home Chat。請從 Orca 側邊欄打開 ${bot}。`,
  chatSlow: 'Orca 打開這個對話花了太久時間。它可能稍後才出現；如果沒有，請再試一次。',
  computerUnknown: (bot) => `面板不知道 ${bot} 在哪台電腦，所以沒有讀取也沒有送出。請關掉面板再打開。`,
  notSentTo: (bot, server, cause) => `沒有送出：讀不到 ${server} 上的項目，${bot} 在那台電腦（${cause}）。`,
  readingYourAnswer: (bot, time) => `${bot} 讀你 ${time} 送出的回答`,
  unreadable: (bots) => (bots.length === 1 ? `讀不到 ${bots[0]}` : `有 ${bots.length} 個 bot 讀不到`),
  tooltipNothing: (missing) => `Bot Inbox：沒有事等你${missing}`,
  tooltipWaiting: (cards, bots, missing) => `Bot Inbox：${cards}${bots}${missing}`,
  tooltipFailed: (reason) => `Bot Inbox：讀不到 bot（${reason}）`,
  notifyOne: (bot) => `${bot} 等你回答`,
  notifyMany: (count) => `有 ${count} 件新的事等你回答`,

  fields: { title: '標題', description: '說明', doneMeans: '完成標準', status: '狀態' },
  movedAfterAnswer: (to) => `你回答後改成「${to}」`,
  moved: (to) => `改成「${to}」`,
  created: '建立項目',
  editedFields: (fields) => `修改了：${fields}`,
  edited: '有修改',

  panel: {
    title: 'Bot Inbox',
    filterByBot: '依 bot 或群組篩選',
    all: '全部',
    botTitle: (bot, needsYou, open) => `${bot}：${needsYou ? `${needsYou} 件等你，` : ''}共 ${open} 件沒做完`,
    botLabel: (bot, needsYou) => `${bot}${needsYou ? `，${needsYou} 件等你` : ''}`,
    groupTitle: (group, members, needsYou, open) =>
      `${group} · ${members.join('、')}\n${needsYou ? `${needsYou} 件等你，` : ''}共 ${open} 件沒做完`,
    groupLabel: (group, members, needsYou) =>
      `${group} 群組：${members.join('、')}${needsYou ? `，${needsYou} 件等你` : ''}`,
    inGroup: (bot, group) => `${bot}（${group}）`,
    openGroupChat: (group) => `打開「${group}」群組對話`,
    linkedPrs: '連結的 PR',
    prsHead: 'PR',
    prsIn: (repo) => `PR · ${repo}`,
    prNumber: (number) => `PR #${number}`,
    prNotRead: '還沒讀取',
    morePrs: (count) => `還有 ${count} 個 PR`,
    openPr: (ref, state) => `在 GitHub 打開 ${ref}${state ? `，${state}` : ''}`,
    snoozedBringBack: (day) => `延到 ${day} · 現在就看`,
    snoozedInOrca: (day) => `在 Orca 裡延到 ${day}`,
    snoozedUntil: (day) => `延到 ${day}`,
    snooze: '晚點再看',
    snoozeMenu: '延到什麼時候',
    waitLine: {
      needsYou: '等你回答',
      answered: '還沒讀到你的回答',
      waiting: '在等別的事',
      working: '正在做',
      planned: '排好了，還沒開始'
    },
    notSent: '回答沒有送出',
    send: (reply) => (reply ? `送出「${reply}」` : '送出回答'),
    sending: '送出中…',
    openChatOf: (bot) => `打開 ${bot} 的對話`,
    openChat: '打開對話',
    image: (at, count) => (count > 1 ? `第 ${at} 張圖，共 ${count} 張` : '圖片'),
    withImages: (count) => `問題附了 ${count} 張圖`,
    enlarge: (image) => `放大：${image}`,
    imageUnread: '這裡看不了',
    imagesInChat: (hidden, count) =>
      hidden === count ? `${count} 張圖要到對話裡看。` : `${count} 張圖中有 ${hidden} 張要到對話裡看。`,
    moreImages: (count) => `再看 ${count} 張圖`,
    previousImage: '上一張',
    nextImage: '下一張',
    zoomIn: '放大',
    zoomOut: '縮小',
    fitImage: (percent) => `符合面板大小，目前 ${percent}`,
    closeImage: '關閉圖片',
    sentTo: (bot) => `已送給 ${bot}，它會接著做。`,
    loadingItem: '讀取中',
    unreadableContent: (reason) => `讀不到這件事：${reason}`,
    botAsks: 'bot 要問你的事',
    itemStands: '目前進度',
    suggested: '可以選的回答',
    recommended: '建議',
    moreReplies: (count) => `對話裡還有 ${count} 個選項`,
    ownAnswer: '其他：自己寫',
    yourAnswer: '你的回答',
    writeOwn: '其他…',
    write: '寫下你的回答…',
    freeAnswer: '到對話裡自由回答',
    moreQuestions: (count) => `對話裡還有 ${count} 個問題`,
    showLess: '收起',
    readMore: '看更多',
    details: '詳細內容',
    history: '紀錄',
    older: (count) => `再看 ${count} 筆舊紀錄`,
    you: '你',
    newSince: '上次看過之後新增的',
    newPrefix: '新的，',
    prOf: (ref, label) => `${ref}：${label}`,
    undoTitle: (reply) => `取消送出「${reply}」（4 秒內）`,
    undoLabel: (reply) => `取消送出「${reply}」`,
    undo: '取消',
    change: '修改',
    answersLeave: '你的回答幾秒後送出',
    severalAllowed: '可以選好幾個',
    next: '下一題',
    sendAnswers: '送出所有回答',
    sendNow: '現在送出',
    sendAgain: '再送一次',
    answeredMark: '（已回答）',
    answerLeaves: (reply) => `「${reply}」幾秒後送出`,
    sendingNow: '送出中',
    sentShort: (bot) => `已送給 ${bot}`,
    replyTip: (reply, bot) => `回答 ${bot}「${reply}」`,
    replyLabel: (reply, bot) => `回答 ${bot}「${reply}」`,
    snoozeTomorrowKey: '延到明天早上 9 點（R）',
    snoozeTomorrow: '延到明天早上 9 點',
    quickSent: (reply, bot, number, group) => `「${reply}」已送給 ${bot}，第 ${number} 件移到「${group}」。`,
    chatNotOpened: '打不開這個對話',
    linkCancelled: '沒有打開。Orca 詢問時請選「打開」；勾「一律允許」之後，這個網站就不會再問。',
    linkNotOpened: '沒有打開：Orca 無法跳出確認。',
    refresh: '重新整理',
    readFailed: '讀不到項目。',
    reading: '讀取中…',
    cannotRead: '讀不到',
    nothingFor: (bot) => `${bot}：沒有事等你`,
    nothing: '沒有事等你',
    unread: (count) => `${count} 件還沒看`,
    carryOn: 'bot 會繼續做，有事要問你會出現在這裡。',
    partial: '有些 bot 讀不到',
    failure: (bot, reason) => `${bot}：${reason}`,
    refreshFailed: '上次更新失敗',
    noneFiltered: '這個篩選沒有項目',
    pickOther: '換一個 bot 看看。',
    keysTitle: '鍵盤操作',
    keys: {
      move: '下一件、上一件',
      send: '送出建議的回答',
      pick: '回答目前的問題，或勾選選項',
      fold: '展開、收起',
      snooze: '延到明天早上 9 點',
      chat: '打開 bot 的對話',
      help: '顯示或隱藏這份說明'
    }
  }
}

/** The strings of the language in use, read at each call so a test can switch it. */
export const t = (): Strings => ({ en, fr, ko, 'zh-TW': zhTW })[current]
