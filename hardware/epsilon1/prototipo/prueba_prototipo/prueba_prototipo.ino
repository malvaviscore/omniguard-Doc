/*
  EPSILON 1 — Prueba por bloques del prototipo en placa perforada (Rev. A2)

  Placa: "ESP32 Dev Module" (DevKit V1 30 pines). Core Arduino-ESP32 3.x.
  Librerias (Gestor de librerias):
    - Adafruit PN532
    - Adafruit SSD1306 + Adafruit GFX
    - Adafruit NeoPixel
    - Ethernet (Arduino, v2.x: soporta W5500)
  Monitor serie a 115200. Menu:
    o OLED   n NFC (lee UID)   e Ethernet (DHCP)   r rele (pulso 1 s)
    l LED RGB   t tono en parlante   m nivel del microfono   i entradas/botones
    a todo (secuencia)   ? ayuda
  En reposo el OLED muestra entradas, botones, tamper y la ultima tarjeta.

  Mapa de pines: igual al de la placa final (docs/EPSILON1-diseno.md §4).
*/
#include <SPI.h>
#include <Wire.h>
#include <Ethernet.h>
#include <Adafruit_PN532.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_NeoPixel.h>
#include <ESP_I2S.h>

// ---- Pines (DevKit V1) ----
constexpr int PIN_SCK = 18, PIN_MISO = 19, PIN_MOSI = 23;
constexpr int PIN_CS_W5500 = 5, PIN_W5500_INT = 4;
constexpr int PIN_CS_NFC = 15, PIN_NFC_IRQ = 13;
constexpr int PIN_SDA = 21, PIN_SCL = 22;
constexpr int PIN_I2S_BCLK = 26, PIN_I2S_WS = 25, PIN_I2S_DOUT = 27, PIN_I2S_DIN = 32;
constexpr int PIN_AMP_SD = 2;
constexpr int PIN_RELAY = 12;
constexpr int PIN_LED = 14;
constexpr int PIN_BTN_CALL = 33, PIN_BTN_FUNC = 0;  // FUNC = boton BOOT del DevKit
constexpr int PIN_IN1 = 34, PIN_IN2 = 35, PIN_IN3 = 36, PIN_TAMPER = 39;

constexpr uint32_t FS = 32000;  // el INMP441/ICS-43434 no baja de ~23 kHz

Adafruit_PN532 nfc(PIN_CS_NFC, &SPI);
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
Adafruit_NeoPixel led(1, PIN_LED, NEO_GRB + NEO_KHZ800);
I2SClass i2s;

bool okOled = false, okNfc = false, okEth = false, okI2s = false;
String ultimaTarjeta = "-";
byte mac[] = {0x02, 0xE5, 0x11, 0x00, 0x00, 0x01};  // MAC local (bit "administrada localmente")

// ------------------------------------------------------------------ OLED
bool probarOled() {
  okOled = oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  Serial.printf("[OLED] %s\n", okOled ? "OK en 0x3C" : "NO responde (revisar SDA=21 SCL=22, 3V3)");
  if (okOled) {
    oled.clearDisplay();
    oled.setTextColor(SSD1306_WHITE);
    oled.setTextSize(2);
    oled.setCursor(0, 0);
    oled.println("EPSILON 1");
    oled.setTextSize(1);
    oled.println("prueba de prototipo");
    oled.display();
  }
  return okOled;
}

// ------------------------------------------------------------------ NFC
bool iniciarNfc() {
  nfc.begin();
  uint32_t v = nfc.getFirmwareVersion();
  if (!v) {
    Serial.println("[NFC] PN532 NO responde (DIP en SPI: 1=OFF 2=ON; SS=15; 3V3)");
    return okNfc = false;
  }
  Serial.printf("[NFC] PN5%02X firmware %d.%d OK\n", (v >> 24) & 0xFF, (v >> 16) & 0xFF, (v >> 8) & 0xFF);
  nfc.SAMConfig();
  return okNfc = true;
}

void probarNfc() {
  if (!okNfc && !iniciarNfc()) return;
  Serial.println("[NFC] Acerca una tarjeta (5 s)...");
  uint8_t uid[7];
  uint8_t len = 0;
  if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &len, 5000)) {
    ultimaTarjeta = "";
    for (uint8_t i = 0; i < len; i++) {
      char b[3];
      snprintf(b, sizeof b, "%02X", uid[i]);
      ultimaTarjeta += b;
    }
    Serial.printf("[NFC] UID (%u bytes): %s\n", len, ultimaTarjeta.c_str());
    led.setPixelColor(0, led.Color(0, 60, 0));
    led.show();
  } else {
    Serial.println("[NFC] Sin tarjeta");
  }
}

// ------------------------------------------------------------------ Ethernet
void probarEthernet() {
  Ethernet.init(PIN_CS_W5500);
  Serial.println("[ETH] DHCP (hasta 10 s)...");
  if (Ethernet.begin(mac, 10000, 2000) == 0) {
    if (Ethernet.hardwareStatus() == EthernetNoHardware)
      Serial.println("[ETH] W5500 NO responde (CS=5, 3V3, SPI)");
    else if (Ethernet.linkStatus() == LinkOFF)
      Serial.println("[ETH] W5500 OK pero sin cable/enlace");
    else
      Serial.println("[ETH] W5500 OK, enlace OK, sin DHCP");
    okEth = false;
    return;
  }
  okEth = true;
  Serial.print("[ETH] OK, IP ");
  Serial.println(Ethernet.localIP());
}

// ------------------------------------------------------------------ Rele
void probarRele() {
  Serial.println("[RELE] ON 1 s (debe sonar el click y cerrar NO-COM)");
  digitalWrite(PIN_RELAY, HIGH);
  delay(1000);
  digitalWrite(PIN_RELAY, LOW);
  Serial.println("[RELE] OFF");
}

// ------------------------------------------------------------------ LED
void probarLed() {
  const uint32_t colores[] = {led.Color(80, 0, 0), led.Color(0, 80, 0), led.Color(0, 0, 80), led.Color(60, 60, 60), 0};
  const char *nombres[] = {"rojo", "verde", "azul", "blanco", "apagado"};
  for (int i = 0; i < 5; i++) {
    Serial.printf("[LED] %s\n", nombres[i]);
    led.setPixelColor(0, colores[i]);
    led.show();
    delay(500);
  }
}

// ------------------------------------------------------------------ Audio
bool iniciarI2s() {
  if (okI2s) return true;
  // Full-duplex en I2S0: BCLK y WS compartidos entre MAX98357A y microfono
  i2s.setPins(PIN_I2S_BCLK, PIN_I2S_WS, PIN_I2S_DOUT, PIN_I2S_DIN);
  okI2s = i2s.begin(I2S_MODE_STD, FS, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO);
  Serial.printf("[I2S] %s\n", okI2s ? "OK 32 kHz / 32 bit" : "ERROR al iniciar");
  return okI2s;
}

void probarTono() {
  if (!iniciarI2s()) return;
  Serial.println("[AUDIO] Tono 1 kHz 1 s (volumen bajo)");
  digitalWrite(PIN_AMP_SD, HIGH);  // habilita el amplificador
  delay(10);
  const int N = 256;
  int32_t buf[N * 2];
  float fase = 0, paso = 2 * PI * 1000.0f / FS;
  uint32_t fin = millis() + 1000;
  while (millis() < fin) {
    for (int i = 0; i < N; i++) {
      int32_t s = (int32_t)(sinf(fase) * 0.10f * 2147483647.0f);  // 10 % de escala
      buf[2 * i] = s;
      buf[2 * i + 1] = s;
      fase += paso;
      if (fase > 2 * PI) fase -= 2 * PI;
    }
    i2s.write((uint8_t *)buf, sizeof buf);
  }
  digitalWrite(PIN_AMP_SD, LOW);
  Serial.println("[AUDIO] fin");
}

void probarMic() {
  if (!iniciarI2s()) return;
  Serial.println("[MIC] Nivel durante 3 s (habla o aplaudi cerca del micro)");
  const int N = 512;
  int32_t buf[N];
  uint32_t fin = millis() + 3000;
  while (millis() < fin) {
    size_t n = i2s.readBytes((char *)buf, sizeof buf) / 4;
    int64_t suma = 0;
    int cuenta = 0;
    for (size_t i = 0; i < n; i += 2) {  // canal izquierdo (L/R del micro a GND)
      int32_t s = buf[i] >> 8;           // 24 bit utiles
      suma += (int64_t)s * s;
      cuenta++;
    }
    float rms = cuenta ? sqrtf((float)(suma / cuenta)) : 0;
    float dbfs = rms > 0 ? 20.0f * log10f(rms / 8388608.0f) : -120;
    int barras = constrain((int)((dbfs + 90) / 2), 0, 40);
    Serial.printf("[MIC] %6.1f dBFS |%.*s\n", dbfs, barras, "########################################");
    delay(100);
  }
}

// ------------------------------------------------------------------ Entradas
void leerEntradas(char *txt, size_t n) {
  snprintf(txt, n, "IN %d%d%d T%c L%c F%c",
           !digitalRead(PIN_IN1), !digitalRead(PIN_IN2), !digitalRead(PIN_IN3),
           digitalRead(PIN_TAMPER) ? 'A' : 'C',      // A = abierto (fuera de la pared)
           digitalRead(PIN_BTN_CALL) ? '-' : 'X',
           digitalRead(PIN_BTN_FUNC) ? '-' : 'X');
}

void probarEntradas() {
  Serial.println("[E/S] 5 s: cerra IN1..IN3 contra GND de bornera, aprieta LLAMADA/BOOT y el tamper");
  uint32_t fin = millis() + 5000;
  char t[40], ant[40] = "";
  while (millis() < fin) {
    leerEntradas(t, sizeof t);
    if (strcmp(t, ant)) {
      Serial.printf("[E/S] %s\n", t);
      strcpy(ant, t);
    }
    delay(20);
  }
}

void ayuda() {
  Serial.println(F("\nEPSILON 1 - prueba: o OLED, n NFC, e Ethernet, r rele, l LED, t tono, m mic, i E/S, a todo, ? ayuda"));
}

void setup() {
  // Salidas en estado seguro primero
  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, LOW);
  pinMode(PIN_AMP_SD, OUTPUT);
  digitalWrite(PIN_AMP_SD, LOW);
  // Los dos CS en alto ANTES de iniciar cualquier dispositivo SPI
  pinMode(PIN_CS_W5500, OUTPUT);
  digitalWrite(PIN_CS_W5500, HIGH);
  pinMode(PIN_CS_NFC, OUTPUT);
  digitalWrite(PIN_CS_NFC, HIGH);

  pinMode(PIN_BTN_CALL, INPUT_PULLUP);
  pinMode(PIN_BTN_FUNC, INPUT_PULLUP);
  pinMode(PIN_IN1, INPUT);  // 34/35/36/39: solo entrada, pull-up externo 10k
  pinMode(PIN_IN2, INPUT);
  pinMode(PIN_IN3, INPUT);
  pinMode(PIN_TAMPER, INPUT);

  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== EPSILON 1 prototipo ===");
  SPI.begin(PIN_SCK, PIN_MISO, PIN_MOSI);
  Wire.begin(PIN_SDA, PIN_SCL);
  led.begin();
  led.setBrightness(80);
  led.clear();
  led.show();

  probarOled();
  iniciarNfc();
  probarEthernet();
  ayuda();
}

void loop() {
  if (Serial.available()) {
    switch (Serial.read()) {
      case 'o': probarOled(); break;
      case 'n': probarNfc(); break;
      case 'e': probarEthernet(); break;
      case 'r': probarRele(); break;
      case 'l': probarLed(); break;
      case 't': probarTono(); break;
      case 'm': probarMic(); break;
      case 'i': probarEntradas(); break;
      case 'a':
        probarOled(); probarLed(); probarRele(); probarTono(); probarMic(); probarNfc(); probarEthernet();
        break;
      case '?': ayuda(); break;
    }
  }

  // Lectura continua de tarjetas sin bloquear (timeout corto)
  static uint32_t tNfc = 0;
  if (okNfc && millis() - tNfc > 300) {
    tNfc = millis();
    uint8_t uid[7], len = 0;
    if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &len, 50)) {
      String s;
      for (uint8_t i = 0; i < len; i++) {
        char b[3];
        snprintf(b, sizeof b, "%02X", uid[i]);
        s += b;
      }
      if (s != ultimaTarjeta) {
        ultimaTarjeta = s;
        Serial.printf("[NFC] tarjeta %s\n", s.c_str());
      }
    }
  }

  // Pantalla de estado
  static uint32_t tOled = 0;
  if (okOled && millis() - tOled > 250) {
    tOled = millis();
    char t[40];
    leerEntradas(t, sizeof t);
    oled.clearDisplay();
    oled.setTextSize(1);
    oled.setCursor(0, 0);
    oled.println("EPSILON 1 prototipo");
    oled.printf("NFC:%s ETH:%s\n", okNfc ? "ok" : "--", okEth ? "ok" : "--");
    if (okEth) {
      oled.print("IP ");
      oled.println(Ethernet.localIP());
    } else {
      oled.println("IP -");
    }
    oled.println(t);
    oled.print("UID ");
    oled.println(ultimaTarjeta);
    oled.display();
  }

  // LLAMADA apretado: LED azul (prueba rapida sin monitor serie)
  static bool llamadaAnt = false;
  bool llamada = !digitalRead(PIN_BTN_CALL);
  if (llamada != llamadaAnt) {
    llamadaAnt = llamada;
    led.setPixelColor(0, llamada ? led.Color(0, 0, 80) : 0);
    led.show();
  }
  if (okEth) Ethernet.maintain();
}
