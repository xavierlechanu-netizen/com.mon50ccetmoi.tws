/**
 * voice-phrases.js — Dictionnaire des phrases prononcées par Nexus Atlas.
 *
 * Avant (corrigé le 7/11/2026) : quand le téléphone n'était pas réglé en français, chaque
 * phrase partait vers un service de traduction Google non officiel (lent, impossible hors
 * connexion, contraire à l'objectif « zéro Google »). Désormais les phrases sont traduites
 * une fois pour toutes ici, et les voix du téléphone les prononcent, même hors connexion.
 *
 * Ajouter une phrase : l'écrire en français dans le code (speak("…")), puis ajouter sa
 * traduction ici. Le test tests/voice-phrases.test.js signale toute phrase oubliée.
 * Ajouter une langue : ajouter son code à VOICE_LANGUAGES et une colonne à chaque entrée.
 */

export const VOICE_LANGUAGES = ["fr", "en", "es"];

/** Phrases fixes : texte français exact → traductions. */
export const PHRASES = {
  // --- Démarrage, GPS, connexion ---
  "Systèmes opérationnels. Bonne route sur mon 50cc et moi.": { en: "Systems operational. Ride safe with mon 50cc et moi.", es: "Sistemas operativos. Buen viaje con mon 50cc et moi." },
  "L'application nécessite l'accès à votre position pour fonctionner.": { en: "The app needs access to your location to work.", es: "La aplicación necesita acceder a su ubicación para funcionar." },
  "Nouvelle tentative de localisation GPS.": { en: "Retrying GPS location.", es: "Nuevo intento de localización GPS." },
  "Le GPS est bloqué. Vérifiez les autorisations de localisation.": { en: "GPS is blocked. Check the location permissions.", es: "El GPS está bloqueado. Compruebe los permisos de ubicación." },
  "Recherche de votre position GPS. L'itinéraire démarrera automatiquement dès que possible.": { en: "Searching for your GPS position. The route will start automatically as soon as possible.", es: "Buscando su posición GPS. La ruta comenzará automáticamente en cuanto sea posible." },
  "Signal GPS insuffisant pour démarrer l'itinéraire.": { en: "GPS signal too weak to start the route.", es: "Señal GPS insuficiente para iniciar la ruta." },
  "Signal GPS récupéré.": { en: "GPS signal recovered.", es: "Señal GPS recuperada." },
  "Mode hors connexion activé.": { en: "Offline mode on.", es: "Modo sin conexión activado." },
  "Connexion rétablie.": { en: "Connection restored.", es: "Conexión restablecida." },
  "Veuillez vous connecter": { en: "Please sign in", es: "Inicie sesión, por favor" },
  "Carte en cours de chargement, veuillez patienter.": { en: "The map is loading, please wait.", es: "El mapa se está cargando, espere por favor." },
  "Paramètres de confidentialité enregistrés. Bienvenue dans la communauté.": { en: "Privacy settings saved. Welcome to the community.", es: "Ajustes de privacidad guardados. Bienvenido a la comunidad." },

  // --- Navigation ---
  "Lieu de départ introuvable.": { en: "Starting point not found.", es: "No se encuentra el punto de partida." },
  "Destination introuvable. Essayez une autre adresse.": { en: "Destination not found. Try another address.", es: "Destino no encontrado. Pruebe otra dirección." },
  "Erreur de calcul d'itinéraire.": { en: "Route calculation error.", es: "Error al calcular la ruta." },
  "Pas de réseau. Rejoignez le tracé affiché.": { en: "No network. Return to the route shown.", es: "Sin red. Vuelva a la ruta mostrada." },
  "Pas de réseau. J'utilise l'itinéraire enregistré.": { en: "No network. Using the saved route.", es: "Sin red. Uso la ruta guardada." },
  "Pas de réseau. Reprise de l'itinéraire enregistré.": { en: "No network. Resuming the saved route.", es: "Sin red. Se reanuda la ruta guardada." },
  "Impossible de calculer l'itinéraire pour le moment. Vérifiez votre connexion.": { en: "Unable to calculate the route right now. Check your connection.", es: "No se puede calcular la ruta por ahora. Compruebe su conexión." },
  "Mode nuit activé.": { en: "Night mode on.", es: "Modo nocturno activado." },

  // --- Guidage pendant le trajet (route-guidance.js, 16/11/2026) ---
  "Recalcul de l'itinéraire en cours.": { en: "Recalculating the route.", es: "Recalculando la ruta." },
  "Vous êtes arrivé à destination. Bonne journée.": { en: "You have arrived at your destination. Have a good day.", es: "Ha llegado a su destino. Que tenga un buen día." },
  "Arrivée prévue dans 5 minutes.": { en: "Arriving in 5 minutes.", es: "Llegada prevista en 5 minutos." },
  "Pause conseillée : vous roulez depuis deux heures.": { en: "Time for a break: you have been riding for two hours.", es: "Se aconseja una pausa: lleva dos horas conduciendo." },
  "Signal GPS perdu, prudence.": { en: "GPS signal lost, take care.", es: "Señal GPS perdida, precaución." },
  "Itinéraire annulé.": { en: "Route cancelled.", es: "Ruta cancelada." },
  "Vous quittez la zone à faibles émissions.": { en: "You are leaving the low-emission zone.", es: "Sale de la zona de bajas emisiones." },

  // --- Profils véhicule ---
  "Profil Trottinette Électrique configuré. Vitesse légale 25 km/h. Pistes cyclables prioritaires.": { en: "E-scooter profile set. Legal speed 25 km/h. Cycle lanes preferred.", es: "Perfil de patinete eléctrico configurado. Velocidad legal 25 km/h. Carriles bici preferentes." },
  "Profil Vélo et VAE configuré. Pistes cyclables prioritaires. Bonne route !": { en: "Bike and e-bike profile set. Cycle lanes preferred. Ride safe!", es: "Perfil de bicicleta y bici eléctrica configurado. Carriles bici preferentes. ¡Buen viaje!" },
  "Profil Voiture Sans Permis configuré. Voies rapides interdites.": { en: "Microcar profile set. Expressways excluded.", es: "Perfil de coche sin carné configurado. Vías rápidas excluidas." },
  "Profil véhicule sauvegardé. Prêt pour le départ.": { en: "Vehicle profile saved. Ready to go.", es: "Perfil del vehículo guardado. Listo para salir." },
  "Alerte Verglas et adhérence réduite détectée. Grip en dessous de 50 pour cent.": { en: "Black ice and reduced grip detected. Grip below 50 percent.", es: "Hielo y adherencia reducida detectados. Agarre por debajo del 50 por ciento." },
  "Mode Éco activé pour des performances optimales.": { en: "Eco mode on for optimal performance.", es: "Modo eco activado para un rendimiento óptimo." },
  "Mode Éco Performances activé.": { en: "Eco performance mode on.", es: "Modo eco rendimiento activado." },
  "Mode Performances Maximales activé.": { en: "Maximum performance mode on.", es: "Modo de máximo rendimiento activado." },

  // --- Sécurité, Ange Gardien, SOS ---
  "SOS manuel activé. Annulez si vous allez bien.": { en: "Manual SOS on. Cancel if you are okay.", es: "SOS manual activado. Cancele si está bien." },
  "Chute détectée. Annulez si vous allez bien.": { en: "Fall detected. Cancel if you are OK.", es: "Caída detectada. Cancele si está bien." },
  "Alerte annulée. Reprise de la navigation.": { en: "Alert cancelled. Resuming navigation.", es: "Alerta cancelada. Reanudando la navegación." },
  "Alerte annulée.": { en: "Alert cancelled.", es: "Alerta cancelada." },
  "Alerte de détresse envoyée à la communauté.": { en: "Distress alert sent to the community.", es: "Alerta de socorro enviada a la comunidad." },
  "Vous avez gagné 12 points mon50cc pour ce trajet.": { en: "You earned 12 mon50cc points for this trip.", es: "Ha ganado 12 puntos mon50cc por este trayecto." },
  "Vous roulez depuis 45 minutes. Attention à la fatigue, envisagez une pause bientôt.": { en: "You have been riding for 45 minutes. Watch out for fatigue and consider a break soon.", es: "Lleva 45 minutos conduciendo. Cuidado con el cansancio, piense en hacer una pausa pronto." },

  // --- Dangers et météo ---
  "Merci de votre vigilance.": { en: "Thank you for staying alert.", es: "Gracias por su atención." },
  "Merci, votre réponse est envoyée.": { en: "Thank you, your answer has been sent.", es: "Gracias, su respuesta se ha enviado." },
  "Votre réponse n'a pas pu être envoyée.": { en: "Your answer could not be sent.", es: "No se ha podido enviar su respuesta." },
  "Attention, nid-de-poule signalé devant vous.": { en: "Caution, pothole reported ahead.", es: "Atención, bache señalado delante." },
  "Prudence, route avec gravillons à proximité.": { en: "Careful, loose gravel nearby.", es: "Precaución, gravilla en la carretera cerca." },
  "Attention, chaussée glissante signalée.": { en: "Caution, slippery road reported.", es: "Atención, calzada resbaladiza señalada." },
  "Zone de travaux signalée sur votre itinéraire.": { en: "Roadworks reported on your route.", es: "Obras señaladas en su ruta." },
  "Accident signalé devant vous. Réduisez votre vitesse.": { en: "Accident reported ahead. Slow down.", es: "Accidente señalado delante. Reduzca la velocidad." },
  "Contrôle de police signalé à proximité.": { en: "Police check reported nearby.", es: "Control policial señalado cerca." },
  "Animal signalé sur la chaussée, ralentissez.": { en: "Animal reported on the road, slow down.", es: "Animal señalado en la calzada, reduzca la velocidad." },
  "Route inondée signalée. Évitez cette zone.": { en: "Flooded road reported. Avoid this area.", es: "Carretera inundada señalada. Evite esta zona." },
  "Alerte de sécurité absolue. Vigilance Rouge Météo France en cours.": { en: "Maximum safety alert. Météo-France red warning in force.", es: "Alerta de seguridad máxima. Alerta roja de Météo-France en curso." },
  "Alerte météo. Pluie détectée sur votre itinéraire. Adhérence réduite, ralentissez.": { en: "Weather alert. Rain on your route. Reduced grip, slow down.", es: "Alerta meteorológica. Lluvia en su ruta. Menos adherencia, reduzca la velocidad." },
  "Alerte météo. Fortes rafales de vent. Maintenez fermement votre guidon.": { en: "Weather alert. Strong gusts of wind. Hold your handlebars firmly.", es: "Alerta meteorológica. Fuertes ráfagas de viento. Sujete bien el manillar." },
  "Alerte critique. Température proche de zéro. Risque extrême de verglas.": { en: "Critical alert. Temperature close to zero. Extreme risk of black ice.", es: "Alerta crítica. Temperatura cercana a cero. Riesgo extremo de hielo." },
  "Orage en cours sur votre secteur. Évitez de rouler si possible.": { en: "Thunderstorm in your area. Avoid riding if you can.", es: "Tormenta en su zona. Evite circular si es posible." },
  "Neige, grêle ou verglas sur votre secteur. Route glissante : roulez très doucement.": { en: "Snow, hail or black ice in your area. Slippery road: ride very slowly.", es: "Nieve, granizo o hielo en su zona. Carretera resbaladiza: circule muy despacio." },
  "Pluie en cours. Chaussée glissante : augmentez vos distances de sécurité.": { en: "It is raining. Slippery road: increase your following distance.", es: "Está lloviendo. Calzada resbaladiza: aumente la distancia de seguridad." },
  "Visibilité réduite (moins de 1 km). Allumez vos feux et réduisez votre vitesse.": { en: "Reduced visibility (under 1 km). Turn on your lights and slow down.", es: "Visibilidad reducida (menos de 1 km). Encienda las luces y reduzca la velocidad." },
  "Trajet de nuit : vérifiez vos feux et portez un équipement visible.": { en: "Riding at night: check your lights and wear visible gear.", es: "Trayecto nocturno: compruebe las luces y lleve ropa visible." },
  "Pas de pluie actuellement sur votre secteur. Bonne route !": { en: "No rain in your area right now. Ride safe!", es: "Ahora mismo no llueve en su zona. ¡Buen viaje!" },

  // --- Communauté, radar, convoi ---
  "Radar social activé. Recherche des pilotes à proximité.": { en: "Social radar on. Looking for riders nearby.", es: "Radar social activado. Buscando pilotos cercanos." },
  "Radar social désactivé.": { en: "Social radar off.", es: "Radar social desactivado." },
  "Mode fantôme désactivé. Radar social actif.": { en: "Ghost mode off. Social radar on.", es: "Modo fantasma desactivado. Radar social activo." },
  "Mode fantôme activé. Vous êtes invisible.": { en: "Ghost mode on. You are invisible.", es: "Modo fantasma activado. Es invisible." },
  "Mode fantôme désactivé. Vous êtes visible.": { en: "Ghost mode off. You are visible.", es: "Modo fantasma desactivado. Es visible." },
  "Vous avez quitté le cortège.": { en: "You have left the group ride.", es: "Ha salido del cortejo." },
  "Enregistrement du Roadbook démarré.": { en: "Roadbook recording started.", es: "Grabación del roadbook iniciada." },
  "Roadbook sauvegardé avec succès.": { en: "Roadbook saved.", es: "Roadbook guardado." },

  // --- Conduite, mécanique, garage ---
  "Alerte ! Régime moteur critique. Ralentissez pour préserver le cylindre.": { en: "Alert! Critical engine speed. Slow down to protect the cylinder.", es: "¡Alerta! Régimen del motor crítico. Reduzca para proteger el cilindro." },
  "Alerte, surchauffe moteur détectée. Coupez le contact immédiatement.": { en: "Alert, engine overheating detected. Switch off the ignition now.", es: "Alerta, sobrecalentamiento del motor. Apague el contacto inmediatamente." },
  "Connexion au flux Open Data du gouvernement et récupération des prix en temps réel.": { en: "Connecting to the government open data feed and fetching live prices.", es: "Conectando con los datos abiertos del Gobierno y obteniendo los precios en tiempo real." },
  "Impossible de contacter le serveur gouvernemental. Veuillez réessayer plus tard.": { en: "Unable to reach the government server. Please try again later.", es: "No se puede contactar con el servidor del Gobierno. Inténtelo más tarde." },

  // --- Assistant, juridique, calendrier ---
  "Mode Défense Juridique activé. Règle numéro 1 : Ne reconnaissez aucun tort à l'oral. Règle numéro 2 : Prenez des photos de la situation et de la plaque adverse. Règle numéro 3 : Remplissez le constat factuellement. En cas de délit de fuite, relevez la plaque et contactez la police.": { en: "Legal defence mode on. Rule number 1: do not admit any fault out loud. Rule number 2: take photos of the scene and of the other vehicle's number plate. Rule number 3: fill in the accident report factually. In a hit-and-run, note the number plate and call the police.", es: "Modo de defensa jurídica activado. Regla número 1: no reconozca ninguna culpa de palabra. Regla número 2: haga fotos del lugar y de la matrícula del otro vehículo. Regla número 3: rellene el parte de forma objetiva. En caso de fuga, anote la matrícula y llame a la policía." },

  // --- Lexique « standard » d'OracleEngine (clés ferry_ahead, start_guardian…) ---
  "Core Universel stabilisé. Liaison totale établie.": { en: "Universal core stabilised. Full link established.", es: "Núcleo universal estabilizado. Conexión total establecida." },
  "Alerte : Vitesse excessive. Ralentissez immédiatement.": { en: "Alert: excessive speed. Slow down now.", es: "Alerta: velocidad excesiva. Reduzca inmediatamente." },
  "ANALYSE : Menace identifiée. Prudence conseillée.": { en: "ANALYSIS: threat identified. Caution advised.", es: "ANÁLISIS: amenaza identificada. Se aconseja prudencia." },
  "Félicitations {pseudo}. Votre expérience a augmenté.": { en: "Congratulations, {pseudo}. Your experience has increased.", es: "Enhorabuena, {pseudo}. Su experiencia ha aumentado." },
  "Ange Gardien activé. Surveillance périmétrique en cours.": { en: "Guardian Angel on. Watching over you.", es: "Ángel Guardián activado. Vigilancia en curso." },
  "Ange Gardien désactivé. Fin de la surveillance.": { en: "Guardian Angel off. Monitoring stopped.", es: "Ángel Guardián desactivado. Fin de la vigilancia." },
  "ATTENTION : DÉPASSEMENT DANGEREUX DÉTECTÉ.": { en: "CAUTION: DANGEROUS OVERTAKING DETECTED.", es: "ATENCIÓN: ADELANTAMIENTO PELIGROSO DETECTADO." },
  "Attention, cet itinéraire inclut une traversée en ferry.": { en: "Caution, this route includes a ferry crossing.", es: "Atención, esta ruta incluye un trayecto en ferri." },
  "Traversée en ferry à un kilomètre. Préparez-vous à l'embarquement.": { en: "Ferry crossing in one kilometre. Get ready to board.", es: "Ferri a un kilómetro. Prepárese para embarcar." },
};

/** Phrases avec une partie variable : $1, $2… reprennent la partie variable telle quelle. */
export const PATTERNS = [
  { re: /^Je ne trouve aucune station service répertoriée dans un rayon de (\d+) kilomètres\.$/, en: "I cannot find any listed fuel station within $1 kilometres.", es: "No encuentro ninguna gasolinera registrada en un radio de $1 kilómetros." },
  { re: /^Content de vous revoir, (.+)\. Systèmes opérationnels\.$/, en: "Welcome back, $1. Systems operational.", es: "Bienvenido de nuevo, $1. Sistemas operativos." },
  { re: /^Attention, (.+) signalé à environ 500 mètres\. Restez vigilant\.$/, en: "Caution, $1 reported about 500 metres ahead. Stay alert.", es: "Atención, $1 señalado a unos 500 metros. Manténgase alerta." },
  { re: /^Attention, danger immédiat signalé à (.+) mètres\. Restez vigilant\.$/, en: "Caution, immediate danger reported $1 metres away. Stay alert.", es: "Atención, peligro inmediato señalado a $1 metros. Manténgase alerta." },
  { re: /^Attention, signalé à proximité : (.+)\.$/, en: "Caution, reported nearby: $1.", es: "Atención, señalado cerca: $1." },
  { re: /^Entretien (.+) sauvegardé dans le cloud\.$/, en: "Service $1 saved to the cloud.", es: "Mantenimiento $1 guardado en la nube." },
  { re: /^Escouade (.+) rejointe\. Activation du radar partagé\.$/, en: "Squad $1 joined. Shared radar on.", es: "Escuadra $1 unida. Radar compartido activado." },
  { re: /^Alerte Safe Ride : (.+) sur votre itinéraire\. Équipez-vous et soyez très prudent avant de prendre la route\.$/, en: "Safe Ride alert: $1 on your route. Gear up and be very careful before setting off.", es: "Alerta Safe Ride: $1 en su ruta. Equípese y tenga mucho cuidado antes de salir." },
  { re: /^Connexion au groupe (.+) en cours\.\.\.$/, en: "Joining group $1...", es: "Conectando con el grupo $1..." },
  { re: /^Événement détecté : (.+) à (.+)\. Destination pré-chargée\.$/, en: "Event detected: $1 at $2. Destination preloaded.", es: "Evento detectado: $1 a las $2. Destino precargado." },
  { re: /^Objectif d'arrivée fixé à (.+)\. Chronos Guard surveille désormais votre fenêtre de départ\.$/, en: "Arrival target set for $1. Chronos Guard is now watching your departure window.", es: "Hora de llegada fijada a las $1. Chronos Guard vigila ahora su hora de salida." },
  { re: /^Alerte Ponctualité : Il est temps de vous équiper\. Départ dans (.+) minutes\.$/, en: "Punctuality alert: time to gear up. Leaving in $1 minutes.", es: "Alerta de puntualidad: es hora de equiparse. Salida en $1 minutos." },
  { re: /^Attention, (.+) est décroché à plus de 500 mètres derrière vous\.$/, en: "Caution, $1 has fallen more than 500 metres behind you.", es: "Atención, $1 se ha quedado a más de 500 metros detrás de usted." },
  { re: /^Cortège\. (.+) signale : (.+)$/, en: "Group ride. $1 reports: $2", es: "Cortejo. $1 informa: $2" },
  { re: /^Alerte Crew ! Le gang (.+) vient de s'emparer du secteur (.+)\.$/, en: "Crew alert! The gang $1 has just taken sector $2.", es: "¡Alerta crew! La banda $1 acaba de hacerse con el sector $2." },
  { re: /^Attention\. (.+)\. Votre score de conduite baisse\.$/, en: "Caution. $1. Your riding score is dropping.", es: "Atención. $1. Su puntuación de conducción baja." },
  { re: /^Entretien enregistré pour : (.+)\.$/, en: "Service saved for: $1.", es: "Mantenimiento registrado para: $1." },
  { re: /^Alerte SOS : Pilote en détresse à (.+) kilomètres\.$/, en: "SOS alert: rider in distress $1 kilometres away.", es: "Alerta SOS: piloto en apuros a $1 kilómetros." },
  { re: /^Bonne nouvelle\. (.+) est en route pour vous aider\.$/, en: "Good news. $1 is on the way to help you.", es: "Buenas noticias. $1 va de camino para ayudarle." },
  // Guidage pendant le trajet (route-guidance.js, route-planner.js). Les consignes IGN restent en français.
  { re: /^Itinéraire calculé sans autoroute\. (.+), arrivée prévue à (.+)\. Bonne route et prudence\.$/, en: "Route calculated, no motorways. $1, arriving at $2. Ride safe.", es: "Ruta calculada sin autopistas. $1, llegada prevista a las $2. Buen viaje y prudencia." },
  { re: /^Itinéraire rodage calculé sans autoroute\. (.+) à parcourir\. Bonne route et prudence\.$/, en: "Running-in route calculated, no motorways. $1 to go. Ride safe.", es: "Ruta de rodaje calculada sin autopistas. $1 por recorrer. Buen viaje y prudencia." },
  { re: /^Itinéraire recalculé\. (.+), arrivée prévue à (.+)\.$/, en: "Route recalculated. $1, arriving at $2.", es: "Ruta recalculada. $1, llegada prevista a las $2." },
  { re: /^Guidage démarré\. (.+)$/, en: "Guidance started. $1", es: "Guiado iniciado. $1" },
  { re: /^Dans ([^,]+), (.+)$/, en: "In $1, $2", es: "En $1, $2" },
  { re: /^Continuez sur (\d+) km\.$/, en: "Continue for $1 km.", es: "Continúe durante $1 km." },
  { re: /^Il vous reste (.+), soit environ (\d+) minutes?\.$/, en: "$1 to go, about $2 minutes.", es: "Le quedan $1, unos $2 minutos." },
  { re: /^Il vous reste (.+), soit environ (\d+) heures\.$/, en: "$1 to go, about $2 hours.", es: "Le quedan $1, unas $2 horas." },
  // Conseils météo à valeur variable (weather-advice.js)
  { re: /^Rafales à (.+) km\/h\. Prudence sur deux-roues\.$/, en: "Gusts up to $1 km/h. Take care on two wheels.", es: "Ráfagas de $1 km/h. Precaución en dos ruedas." },
  { re: /^Il fait (.+) °C : risque de verglas par endroits\. Gants recommandés\.$/, en: "It is $1 °C: risk of black ice in places. Gloves recommended.", es: "Hace $1 °C: riesgo de hielo en algunos tramos. Se recomiendan guantes." },
];

// Le pilote est appelé par son pseudo (16/11/2026) : avant, Nexus Atlas disait « pilote » à tout le monde.
const PILOT_FALLBACK = { fr: "pilote", en: "rider", es: "piloto" };
const HELLO = { fr: "Bonjour", en: "Hello", es: "Hola" };

/**
 * Remplace {pseudo} par le pseudo du pilote (« pilote » si personne n'est connecté) et, avec
 * greet, commence par « Bonjour <pseudo>. ». Le texte est déjà dans la langue `lang`.
 * Le pseudo est limité à 30 caractères et débarrassé des signes qui gêneraient la voix.
 */
export function personalizeVoiceText(text, lang, name, { greet = false } = {}) {
  const pseudo = String(name || "").replace(/[<>{}[\]\\|"`]/g, " ").replace(/\s+/g, " ").trim().slice(0, 30);
  const said = String(text ?? "").replace(/\{pseudo\}/g, pseudo || PILOT_FALLBACK[lang] || PILOT_FALLBACK.fr);
  if (!greet || !pseudo) return said;
  return `${HELLO[lang] || HELLO.fr} ${pseudo}. ${said}`;
}

/**
 * Texte à prononcer dans la langue demandée.
 * @returns {{ text: string, lang: string, translated: boolean }} lang = langue réelle du texte
 */
export function translateForVoice(text, lang) {
  const original = String(text ?? "");
  if (lang === "fr" || !VOICE_LANGUAGES.includes(lang)) {
    return { text: original, lang: "fr", translated: lang === "fr" };
  }
  const exact = PHRASES[original]?.[lang];
  if (exact) return { text: exact, lang, translated: true };

  for (const pattern of PATTERNS) {
    const match = original.match(pattern.re);
    if (match && pattern[lang]) {
      return { text: pattern[lang].replace(/\$(\d)/g, (_, i) => match[Number(i)] ?? ""), lang, translated: true };
    }
  }
  // Pas encore traduite : dite en français (rien n'est envoyé à un service externe)
  return { text: original, lang: "fr", translated: false };
}
