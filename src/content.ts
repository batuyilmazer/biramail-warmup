/**
 * Plain, varied, conversational mail. Seed mail should look like what people send each other:
 * short, no links, no images, no marketing words.
 */

export type Rng = () => number

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)] as T

const TR = {
  subjects: [
    'Hafta sonu planı',
    'Toplantı notları',
    'Kısa bir soru',
    'Dünkü konuşma hakkında',
    'Kitap önerisi',
    'Yarın için',
    'Proje durumu',
    'Fotoğraflar',
    'Akşam yemeği',
    'Hatırlatma',
    'Teşekkürler',
    'Bir fikir',
  ],
  greetings: ['Merhaba', 'Selam', 'Merhaba nasılsın', 'Selam, umarım iyisindir'],
  bodies: [
    'Dün konuştuğumuz konuyu biraz daha düşündüm. Bence önce küçük bir deneme yapıp sonra karar verelim.',
    'Cumartesi için hava güzel görünüyor, sahilde yürüyüş yapabiliriz. Sen ne dersin?',
    'Notları toparladım, birkaç madde eksik kaldı. Bir bakabilirsen sevinirim.',
    'Geçen hafta bahsettiğin kitabı aldım, ilk bölümleri çok keyifliydi.',
    'Yarınki görüşmeyi saat ikiye almak mümkün mü? Sabah biraz yoğun olacağım.',
    'Proje iyi gidiyor, bu hafta ilk sürümü bitirmeyi umuyorum.',
    'Akşam için yer ayırttım, yedi buçukta orada olursak iyi olur.',
    'Mutfaktaki dolap için ölçüleri aldım, hafta sonu bakmaya gidebiliriz.',
    'Sunum için birkaç grafik hazırladım, gerisini birlikte tamamlarız.',
    'Bahçedeki domatesler bu yıl çok iyi oldu, sana da biraz ayırdım.',
  ],
  closings: ['Görüşmek üzere', 'Sevgiler', 'Kolay gelsin', 'İyi günler', 'Haberleşelim'],
  replies: [
    'Teşekkürler, aldım. Akşam bakıp dönerim.',
    'Harika, bence de olur.',
    'Tamamdır, öyle yapalım.',
    'Süper, haber verdiğin için sağ ol.',
    'Olur, ben de o saatte uygunum.',
  ],
} as const

const EN = {
  subjects: [
    'Weekend plans',
    'Meeting notes',
    'Quick question',
    'About yesterday',
    'Book recommendation',
    'For tomorrow',
    'Project update',
    'Photos',
    'Dinner',
    'Reminder',
    'Thanks',
    'An idea',
  ],
  greetings: ['Hi', 'Hello', 'Hey', 'Hi there, hope you are well'],
  bodies: [
    'I thought a bit more about what we discussed yesterday. Maybe we try a small test first and decide after.',
    'The weather looks good for Saturday, we could walk along the coast. What do you think?',
    'I put the notes together, a couple of items are still missing. Could you take a look?',
    'I picked up the book you mentioned last week, the first chapters were great.',
    'Could we move tomorrow’s call to two o’clock? My morning is going to be busy.',
    'The project is going well, I hope to finish the first version this week.',
    'I booked a table for tonight, it would be good to be there by half past seven.',
    'I prepared a few charts for the presentation, we can finish the rest together.',
  ],
  closings: ['See you soon', 'Best', 'Cheers', 'Have a good day', 'Talk soon'],
  replies: [
    'Thanks, got it. I will have a look tonight.',
    'Great, sounds good to me.',
    'Sure, let us do that.',
    'Perfect, thanks for letting me know.',
    'Works for me, I am free then too.',
  ],
} as const

export interface Message {
  subject: string
  text: string
  html: string
}

const toHtml = (text: string) =>
  text
    .split('\n\n')
    .map(
      (p) => `<p>${p.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, '<br>')}</p>`,
    )
    .join('')

/** A short personal note from `senderName` to `toName`. */
export function compose(rng: Rng, senderName: string, toName: string): Message {
  const lang = rng() < 0.7 ? TR : EN
  const extra = rng() < 0.4 ? `\n\n${pick(rng, lang.bodies)}` : ''
  const text = `${pick(rng, lang.greetings)} ${toName},\n\n${pick(rng, lang.bodies)}${extra}\n\n${pick(rng, lang.closings)},\n${senderName}`
  return { subject: pick(rng, lang.subjects), text, html: toHtml(text) }
}

export function composeReply(rng: Rng, subject: string, name: string): Message {
  const lang = /[çğıöşüÇĞİÖŞÜ]/.test(subject) || TR.subjects.includes(subject as never) ? TR : EN
  const text = `${pick(rng, lang.replies)}\n\n${name}`
  return { subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, text, html: toHtml(text) }
}

/** "ayse.yilmaz@gmail.com" -> "Ayse". */
export function firstName(address: string): string {
  const local = address.split('@')[0] ?? ''
  const word = local.split(/[._\-+\d]/).find((w) => w.length > 1) ?? local
  return word.charAt(0).toUpperCase() + word.slice(1)
}
