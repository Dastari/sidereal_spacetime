// Written by scripts/build-structural-hidden.ts. Do not edit by hand.
/** For each part of a piece: material, the mark of its shape once the small
 * bevels are gone, and one bit for every triangle that nobody can see from outside. */
export const STRUCTURAL_HIDDEN: Readonly<
  Record<
    string,
    { sha256: string; parts: readonly (readonly [string, string, string])[] }
  >
> = {
  "hull.straight.a": {
    sha256: "4f137c7d0f4c3afb100d49a42e141cb56d314a9913af908717f66df7394478bf",
    parts: [
      [
        "secondary",
        "1264:21274.315",
        "MDHA/wPA/wNAPAAAAPw//////////x/APwDAwAAAPwAAAAgwA/w/APw/AMADAADA/zNAswDA/wMADAAAAPw/MDDA/wPA/wMAPAAAAPw/A/w/APw/AMADAADA/wMB8AM/8AMAwAMAAAA8ADDA/wPA/wMAPAAAAPw/A/w/APw/AMADAADA/wMAAgAAAAAAAAAAMMD/A8D/AwA8AAAA/D8=",
      ],
      [
        "dark",
        "384:5788.698",
        "PwADMAADMDAAMAADAwADMAADMAADAwADMAAAP0ALMAADMAADADMAADwAAzAAAzAA",
      ],
      [
        "trim",
        "864:6029.074",
        "S/z/z///T/8zPMPD/z/A/wPA/wMAPAAAAPw/D/DADAMAPw/MMADwAwPwMAzDzDAA8DPMDAMAPzAMAzAAAzAwwAwDAD//////////////PwDwAwDwAz88AADAPzwDMAAD8AM/IMAADMAAMAAD",
      ],
      ["emit_b", "60:425.676", "MPDP//zPAwA="],
      ["yellow", "12:87.547", "AwA="],
      [
        "wall_dark",
        "252:5838.776",
        "AAAwAMAMADAwAAwzAwAAAAMwAMAMADAwAAwzAwAAAAM=",
      ],
      [
        "secondary",
        "360:10129.280",
        "AAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAA/AAA/AAA8AAAA",
      ],
      ["emit_a", "120:4057.596", "AMA/APw/APz/w////wPA"],
    ],
  },
  "hull.straight.b": {
    sha256: "72721f14658d06f592c35fafff308163290cc9d8c77325e2a67cfd92b79216f1",
    parts: [
      [
        "secondary",
        "740:12819.088",
        "MDHA/wPA/wNAPMA8APy//zzC/wPA/wMAPAAAAPw/MDDA/wPA/w8APMAAPPz/EAE/8AM/AAD8wAMAwAMAA/w/APw/AMADAADA/zPA/wPA/wMAPAAAAPw/AAAAAAAA",
      ],
      [
        "dark",
        "528:3251.902",
        "PwADMAADMAADMAADMAADMADP8AzPMzAAAzAAAzAAAzAAP/ADPwADP/ADMAADMDAAMAADAPADM/D/////////MAAw",
      ],
      [
        "primary",
        "1128:9579.187",
        "A/w/DPw/A8ADAADC/zPD/wP//wMT/AM8QPw/AYAAADAwgAgDADOA4C8BCDAAADCACAMAMwDAywAAAACA3QAAAwD8//8PAPAAAABwM0A7AADcAAA8AAAA/D8AMAAD8AM/8AD/AP8ADwAA/MAP/MAPPAA8wAM8PMD//8D//8A/wAM8/P+AAwsE8P8uP+8/",
      ],
      [
        "trim",
        "372:1302.202",
        "wxAAADDA/wPA/wMAPAAAAP8/AzAAA/ADP/AA8AMA8P8/PADAwz88A/AAA/ADPwA=",
      ],
      ["emit_b", "36:-52.860", "//zP/ww="],
      ["emit_a", "12:49.240", "/ww="],
      [
        "wall_dark",
        "252:5850.891",
        "AAAwAMAMADAwAAwzAwAAAAMwAMAMADAwAAwzAwAAAAM=",
      ],
      [
        "secondary",
        "360:10128.995",
        "AAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAADAAATAAA8AAAA",
      ],
      ["emit_b", "108:3699.237", "/APA/wPA/z/8//8/AAw="],
    ],
  },
  "hull.straight.c": {
    sha256: "5b2facadb4bbba237472ca61c624c92a19b559841a0d31cdd716b2a7fc8a169f",
    parts: [
      [
        "secondary",
        "1096:21789.203",
        "YvD/QALwAODxA/8PAP////AAAP///8Tw/wAQDwDPAD/wA7zDw/D/AAAPAD/8PwDAA8ADAwDMAAADA8AwPwAAAADAAgAAAAAAAAAAAzAAAwAE8MMA8AMAAA4AAADxCkXCAwBAwcY2MMAx0GcwAAAAAAAAAAAAGBDL4hgg0gAAAAAAAAAAALYQfLg=",
      ],
      [
        "dark",
        "556:8123.936",
        "QMAADAwADMAADPz//w/A/8PAADAMAMEPDAAMwC/wAi/AAAzAAAzAAAzAAAzAAAzADMAADAAMmEAQN+MMCAAAAACCAFopCA==",
      ],
      [
        "primary",
        "1650:7902.081",
        "AACAYfl/AIAHgP///////f////n/AQAfARAAAAAAUACAAQAG+H8A+H8AgAcAAID/Z4b/B5b/Bwb4ARiA+38G+H8A+H8AgAcAAID/5x9m+H9g+H9ggB+AAbj/hxkIBgCEAQaYYABgAA4AgAEAYAAAGBgAFgZ4hoGHYeAZ/h8A/h8A4AEAAOD/AQYYDDDDAMCPQMAXcAsAMAoSQACA2BgAAAAAYCAAAAAAAAAAAAAAAAAAAAAAAABAHAIAAACb4IIBAAAEAAAgABAASAkAABAC",
      ],
      [
        "trim",
        "808:10788.344",
        "MAD//////////////////////////w/A/w/A8P8AAA8APwwDL8PAMDD8PwDAA8DPwf8PwC/8AgA/8AM/8AMPAA/wAA8/8AM/cAIMwMDDM7MPAA8DAAAAAAAAAIA/zozzOu4EAAA=",
      ],
      ["emit_a", "20:193.757", "+AcO"],
      ["emit_b", "12:48.102", "/w8="],
      ["secondary", "120:4239.625", "AAAwAMAMADAwAAwzAwAA"],
      [
        "dark",
        "480:13067.978",
        "AAMwAAMwAAMwAAMAAAAAAgIAAAAAAAAwAAMwAAMwAAMwAAMADAAAAADAAAAAAAAwAMAIAAAAAAggAAAA",
      ],
      [
        "trim",
        "360:8297.699",
        "AAMAAAAAAAAAADAAAAAwAAAAAAAAAAAAAQAAAAMAwAAAAAAAMAAAAAAAAAAA",
      ],
      ["scr_blue@mid", "12:283.774", "AAM="],
    ],
  },
  "wall.straight.a": {
    sha256: "1ef836cc1408e1207a39ded25eb3bbecfbacf61139d803dff09413e7b93e8863",
    parts: [
      [
        "wall_dark",
        "516:8035.931",
        "AAMwAMAMADAwAAwzAwAAAAMwAMAMADAwAAwzAwAAAAMwAAMAzAAAAwPAMDMAAAAwAAMAzAAAAwPAMDMAAAAwFAU=",
      ],
      [
        "secondary",
        "720:14531.441",
        "AAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAA/AAA/AAA8AAAAAAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAA/AAA/AAA8AAAA",
      ],
      ["emit_a", "240:6037.298", "AMA/APw/APz/w////wPAAMA/APw/APz/w////wPA"],
    ],
  },
  "wall.straight.b": {
    sha256: "7943eb6ce89e5a4aa0a5357f9bdbe47a847af67a1d1716fa285d1aaa4c1e793f",
    parts: [
      [
        "wall_dark",
        "516:8035.965",
        "AAMwAMAMADAwAAwzAwAAAAMwAMAMADAwAAwzAwAAAAMwAAMAzAAAAwPAMDMAAAAwAAMAzAAAAwPAMDMAAAAwFAU=",
      ],
      [
        "secondary",
        "720:14489.411",
        "AAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAADAAADAAA8AAAAAAMAzAAAAwPAMDMAAAAwAMAMADAwAAwzAwAAAAMwAAMAAAADAAADAAA8AAAA",
      ],
      ["emit_b", "216:5518.913", "/APA/wPA/z/8//8/AMw/APw/APz/w////wPA"],
    ],
  },
  "wall.straight.c": {
    sha256: "24ad0f7342673dab54f852274de9e262080535e809edcee6a9b1614a1a44a5bd",
    parts: [
      [
        "secondary",
        "252:6887.371",
        "AAMwAMAMADAwAAwzAwAAAAMwAMAMADAwAAwzAwAAFAU=",
      ],
      [
        "dark",
        "960:18270.245",
        "AAMwAAMwAAMwAAMAAAAAAAAAAAAAAAAwAAMwAAMwAAMwAAMADAAAAADAAAAAAAAwAIAMAAAAAAAAAAAAAAMwAAMwAAMwAAMAAAAAAQAAAAAAAAAwAAMwAAMwAAMwAAMAAAAAAADAAAAAAAAwAMAAAAAAAAgAAAAA",
      ],
      [
        "trim",
        "720:10823.792",
        "AAMAAAAAAAAAACAAAAAwAAAAAAAAAAAAAAAAAAMAAAAAAACAAAAAAAAAAAAAAAMAAAAAAAAAACAAAAAwAAAAAAAQAAAAAgAAAAMAQAAAAAAAAAAAAAAAAAAA",
      ],
      ["scr_blue@mid", "24:359.830", "AAMw"],
    ],
  },
  "canopy.straight": {
    sha256: "1047b6033337bdf264fc4579f26853b6e57b607ea1d2a0d6a24227a4744c914c",
    parts: [
      [
        "secondary",
        "1056:19132.276",
        "MMh8Mzez/DA8wMA/wAAAAAAAAAAAAAAAAAAA/M////zPMAA8MAMz8AA8wAA8wAAAAAAAIAABwAAAxAAA/M////zPMAA8MAMz8AA8wAA8wAAAAAAAIAABwAAAxAAA/M////zPMMh8Mzez/Dg8wMA/wAAAAAAAAAAAAAAAAAAA/M////zP",
      ],
      ["trim", "48:905.568", "wMzMzAzM"],
      ["emit_a@low", "144:2598.764", "APz//w/A////APz//w/A////"],
      ["emit_a", "96:1682.530", "ADMAADMAADMAADMA"],
    ],
  },
  "post.normal": {
    sha256: "2e7cbec6386dd7582236c334d472b85d063e2ad72383f133b9df7b7d7d6d2c7c",
    parts: [
      ["secondary", "216:3517.371", "MAA/8AM/8AM8wAM8wAMDAAAAAAAAAAAAQABA"],
      ["dark", "48:411.193", "wADAADMA"],
      [
        "trim",
        "272:2701.198",
        "AAMAAAAAAAAAAAAAADAAAAAAAAAAAAAAAAAAAAD//wAAAA==",
      ],
      ["emit_b", "24:185.144", "ADMA"],
      ["primary", "108:2454.495", "AAAAAAAAAAAAAAAAAAw="],
    ],
  },
  "floor.square.plate": {
    sha256: "c1b3a6ce890230738bdf3440b335c48139d6feca455e3a2eade949a8e7318aa6",
    parts: [
      ["deck", "12:-170.208", "AAw="],
      ["deck_dark", "60:-775.465", "AzAAAzAAAAA="],
      ["trim", "48:-569.992", "AAzAAAzA"],
    ],
  },
  "floor.slope1.plate": {
    sha256: "923afcd762d1bd1343f22822f33be7fe496839ebf967162def6898c4d213f6c6",
    parts: [
      ["deck", "66:-545.124", "wA8cjgeAhwAA"],
      ["deck_dark", "56:-499.442", "AASc8AyCCA=="],
      ["trim", "144:-1562.022", "AMAAAAAAAABAAAAAAAAAIAAA"],
    ],
  },
  "floor.slope2.plate": {
    sha256: "d8e1636215299ae3e13779addc4e95c78da04268a600c1d8076e3ed781f625a5",
    parts: [
      ["deck", "196:-960.428", "AD/wAz/wAPAAHsoPPMADTxQDAAAmFgAACA=="],
      ["deck_dark", "112:-538.353", "BoAGACgwLqcBAEgkAAA="],
      ["trim", "48:-195.592", "AAzAAAzA"],
    ],
  },
  "roof.square.plate": {
    sha256: "c7c2f010de6caa9a28fb8d45ea4036fc4e4f0583844a9eccc4d51ac9b8774f94",
    parts: [
      ["secondary", "12:-181.062", "AAw="],
      ["dark", "72:-935.835", "AzAAAzAAAyAI"],
      ["trim", "48:-577.132", "AAzAAAzA"],
    ],
  },
};
