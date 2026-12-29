// Appmodus (kommer i neste steg): innlogging, henting fra Garmin og lokalt lager.
export async function startApp(): Promise<void> {
  document.querySelector("#subtitle")!.textContent = "Ingen data ennå.";
}
