import type {ReactElement} from 'react'

// Optical variants for a 24-unit circle. Keep the geometry local so opening
// a private contact never makes a request to an employer or a logo service.
export const localMarks = new Map<string,ReactElement>([
  ['x5tech', <g fill="#95ff42">
    <path d="M2.1 5h6.6c5.1 0 7.1 2.8 7.6 5.2C14.3 7.6 12 7.8 9 7.8H5.5l.5 3.3c.4 3.1.9 5.9 2.8 7-3.5-.5-5.3-2.5-5.9-7.5Z"/>
    <path d="M7.1 10.2h2.5l1.5 2.2 1.5-2.2H15l-2.6 3.7 2.8 4h-2.6l-1.6-2.4-1.6 2.4H7l2.8-4zm8.9 0h5.1l-.2 1.7h-3.3l-.2 1.3c1.7-.8 4.1-.1 4.1 2.2 0 3.5-5.2 3.7-6.1.7l1.9-.3c.5 1.2 2.2.9 2.2-.4 0-1.1-1.5-1.4-2.1-.6h-1.9Z"/>
  </g>],
  ['t2', <path d="M3 5.6h8v2.5H3zm0 3h8v1H8.5v1.5h-3V9.6H3zm2.5 3h3v2.5h-3zm0 3h3v3.8h-3zm6.4-6.5c1.2-3.9 8.1-3.9 9 0zm-.3.5h3.8l-.5 2.5h-3.3zm5.9 0H21l-.2 2.5h-3.5zm-.5 3h3.6l-2 2.5H15zm-2.6 3h4.1l-.9.9H21v2.9h-9.3v-1.2Z"/>],
  ['psb', <g>
    <path fill="#f06423" d="M4.6 4.6h9.2v4.6H9.2v4.6H4.6z"/>
    <path fill="#272b68" d="M19.4 19.4h-9.2v-4.6h4.6v-4.6h4.6z"/>
  </g>],
  ['rt', <g>
    <path fill="#f05223" d="M10 15.7 14.7 20H8.6q-1.8-.1-1-1.6Z"/>
    <path fill="#7800ff" d="M11 3.1 17.1 9 7.9 18.5q-.7 1.2.8 1.5-1.7 0-1.7-1.7V8q0-.9.5-1.4Z"/>
  </g>],
  ['sogaz', <path fill="#073b82" d="M19.6 9.3h-4.4a3.7 3.7 0 0 0-3.2-1.8c-5.2 0-5.2 9 0 9a3.5 3.5 0 0 0 3.3-2h4.4a7.5 7.5 0 0 1-7.7 5.7c-10.9 0-10.9-16.4 0-16.4 4 0 6.7 2.2 7.6 5.5Z"/>],
  ['mercuryo', <path fill="none" stroke="#6747fa" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.7 7.2 9c1.1-2.7 3.6-2.2 3.8.4l.5 5.3 2.7-5.6c1.4-2.8 3.6-2.4 4.1.4l1.2 6.2"/>],
  ['purrweb', <path fill="#fff" fillRule="evenodd" d="M4 5.4 9 8a13 13 0 0 1 6 0l5-2.6v8c0 3.8-3.9 5.7-8 5.7s-8-1.9-8-5.7zm3.3 7.4a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 1 0-3.4 0zm6.1 0a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 1 0-3.4 0Z"/>],
  ['selectel', <path fill="#fff" d="M18 9.1h-2.6c-.7-3.7-6.3-3.6-6.3-.6 0 2.7 8.4 1.7 8.9 6.1h-2.7c-1.2-2.4-8.8-1-8.8-6.1 0-5.9 10.3-6.5 11.5.6Zm-12 6 2.6-.4c.8 3.8 6.6 3.6 6.9.9H18c-.3 5.7-10.8 6.2-12-.5Z"/>],
  ['timewebcloud', <path fill="#fff" d="M9.3 4.5 16.9 12l-7.6 7.5-2.1-2.2 5.3-5.3-5.3-5.3Z"/>],
  ['mws', <path fill="#fff" d="M4.5 11V5h2.1l1.6 3.1L9.8 5H12v6h-1.8V7.5l-1.4 2.7H7.6L6.2 7.5V11Zm8.1-6h1.8l.9 3.5 1-3.5H18l1 3.5.9-3.5h1.5L20 11h-1.8l-1.1-3.5-1 3.5h-1.9Zm7.1 9.5h-1.9c-.2-1-2.6-1-2.6-.1 0 .9 4.6-.1 4.6 2.6 0 2.9-6.7 3-6.7-.1h2c.2 1.2 2.8 1 2.8.2s-4.6 0-4.6-2.6c0-2.7 6.2-2.9 6.4 0Z"/>],
  ['ucell', <path fill="#fff" d="M5 5.6h4v8.2a3 3 0 0 0 6 0V5.6h4v8.2c0 8.7-14 8.7-14 0Z"/>],
  ['yclients', <path d="M4.6 6.5h6.7L8 11.9Zm9 0h5.8l-9.3 14-2.8-4.4Z"/>],
  // Compact monograms for wordmarks that become illegible at chip size.
  ['aaadesign', <path fill="none" stroke="#fff" strokeWidth="2.1" d="M3 16.6 7.2 7.3l2.4 5.2m-1.8 4.1L12 7.3l2.4 5.2m-1.8 4.1 4.2-9.3 4.2 9.3"/>],
  ['webest', <path fill="#fff" d="M2.7 6h3.6l2.3 8L11 6h2.5l2.4 8L18 6h3.4L18 18h-3.8l-2-6.6L10 18H6.2Z"/>],
  ['keysso', <path fill="#fff" d="M5.7 5.2h3.6v5.5l5-5.5h4.4l-6.1 6.5 6.4 7.1h-4.6l-5.1-6v6H5.7Z"/>],
  ['kvadra', <path fill="#fff" d="M5 5h3.5v14H5zm4.2 7L15 5h4.3l-5.9 7 6 7H15Z"/>],
  ['krasgorgaz', <path fill="#fff" d="M4.3 6h2.8v5L10 6h3.2l-3.6 5.7 3.9 6.3h-3.4l-3-5.4V18H4.3zm9.9 0H21v2.6h-4V18h-2.8Z"/>],
  ['cloudru', <path fill="#26d07c" d="M4 7 11 4v16l-7-3zm9-3 7 3v4h-7zm0 9h7v4l-7 3z"/>],
  ['domrf', <g fill="#132f44">
    <path d="M4 10V8.1L12 3l8 5.1V10L12 5.2zM5 11h2.3v6H5zm4.4 0h2.3v6H9.4zm4.4 0h2v6h-2zm4 0h1.7v6h-1.7z"/>
    <path fill="#72bf44" d="M4 18.3h16v1.9H4z"/>
  </g>],
  ['kontur', <g>
    <path fill="#f01318" d="M4 4h16v16H4z"/>
    <path fill="white" d="m6 11 1.8-1.8 3.2 3.1 5.7-5.7 1.7 1.8L11 16z"/>
  </g>],
  ['setka', <path fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" d="M10 4 7 20m10-16-3 16M5 9h15M4 15h15"/>],
  ['renins', <g>
    <path fill="#fff" fillRule="evenodd" d="M5.2 6.7h5.3c6 0 6 8 0 8H8v4.1H5.2zM8 9v3.4h2.3c2.4 0 2.4-3.4 0-3.4z"/>
    <path fill="#b9e63a" d="M13.5 4.7h7L17 10.9z"/>
  </g>],
  ['beeline', <path fill="#171717" d="M3.08 4a12 12 0 0 1 17.84 0C18 6.4 6 6.4 3.08 4ZM.55 8.4C6 11.6 18 11.6 23.45 8.4q1.1 3.2 0 7.2C18 19 6 19 .55 15.6q-1.1-4 0-7.2M3.1 20c4 1.8 13.8 1.8 17.8 0a12 12 0 0 1-17.8 0"/>],
  ['gpb', <g stroke="white" fill="none" strokeWidth="1.55" strokeLinecap="round">
    <path d="M5.5 8a7.8 7.8 0 0 1 11.7-2C20.8 9 5.3 8.3 4.2 12.3M19.8 11.7C18.7 15.7 3.2 15 6.8 18a7.8 7.8 0 0 0 11.7-2M4.6 15.1C5.7 11.9 18.5 12 19.4 8.9"/>
  </g>],
  ['megafon', <g fill="#fff">
    <path d="M11.5 0H13v12q0 1.35-1.35 1.35h-1V24h-1.5V13.2q0-1.35 1.35-1.35h1z"/>
    {[[9.25,8.35],[13.2,17],[16.65,17],[20.1,17]].map(([x,y])=><circle key={x} cx={x} cy={y} r="1.4"/>)}
  </g>],
  ['tjournal', <path fill="#151515" d="M2.2 7h7.2v2H7v8H4.6V9H2.2zm12.5 0h2.1v4h.7l2-4h2.2l-2.6 4.8 2.8 5.2h-2.4l-2-4h-.7v4h-2.1v-4h-.6L12 17H9.6l2.9-5.2L9.9 7h2.3l1.9 4h.6z"/>],
  ['koronapay', <path fill="white" fillRule="evenodd" d="M12 3.7 13.6 5 12 6.4 10.4 5zM4 10q3-2.8 7.4-2.8v8.4H6.5zm2 0 1.8 4h2V8.9q-2 .2-3.8 1.1m14 0-2.5 5.6h-4.9V7.2Q17 7.2 20 10zm-2 0q-1.8-1-3.8-1.1V14h2zM6.5 17h11v1.6h-11z"/>],
  ['bitrix24', <path fill="white" fillRule="evenodd" d="M11 16.7H3.7c.5-5.1 5.2-5.4 5.2-7.2q0-1.8-4.4-.4l-.6-1.6C8.3 5.6 11 7 11 9.4c0 3-4.2 3.4-4.5 5.5H11zm.5-4 5-6h1.7v6H20v1.7h-1.8v2.3H16v-2.3h-4.5zm2.4 0H16V10z"/>],
  ['ipoteka', <g fill="#777e86">
    <path d="M12 3.4a8.6 8.6 0 1 0 8.6 8.6h-3.2a5.4 5.4 0 1 1-5.4-5.4Z"/>
    <circle cx="12" cy="12" r="3.7"/><circle cx="17.1" cy="6.9" r="2.1"/>
  </g>],
  ['dzen', <path fill="#fff" d="M12 2c.9 8.8 1.2 9.1 10 10-8.8.9-9.1 1.2-10 10-.9-8.8-1.2-9.1-10-10 8.8-.9 9.1-1.2 10-10"/>],
  ['goldapple', <path fill="#171717" fillRule="evenodd" d="M12 8.2C2 4.1 3.3 19.6 10 19.6l2-.5 2 .5c6.7 0 8-15.5-2-11.4m-.5-1C12 4 14 2.8 17 2.7c-.2 2.7-1.9 4.5-5.5 4.5M12 10l-2.2-.5C5 9.6 7.3 18.3 10.2 17.6L12 17l1.8.6C16.7 18.3 19 9.6 14.2 9.5Z"/>],
  ['citilink', <g stroke="white" strokeWidth="2" fill="none">
    <rect x="3.7" y="5.6" width="16.6" height="12.8" rx="2.1"/>
    <path d="M15.2 10.4a3.6 3.6 0 1 0 0 3.2"/>
  </g>],
  ['yandex', <path fill="#fff" d="M17 3.8v16.4h-3V6.1h-1.4c-2.3 0-3.5 1.1-3.5 3 0 2 1.1 3 3.3 4.5l.8.5-4 6.1H5.9l3.7-5.5C7.2 13.1 6 11.6 6 9.2c0-3.4 2.4-5.4 6.5-5.4Z"/>],
  ['alice', <path fill="#fff" d="M12 4c2.6 0 8.6 9.4 8.1 11.8C19.5 19 4.5 19 3.9 15.8 3.4 13.4 9.4 4 12 4Z"/>],
  ['ozon', <path fill="#fff" fillRule="evenodd" transform="rotate(-20 12 12)" d="M2.6 12a9.4 7.5 0 1 0 18.8 0 9.4 7.5 0 1 0-18.8 0Zm4 0a5.4 3.8 0 1 0 10.8 0 5.4 3.8 0 1 0-10.8 0Z"/>],
  ['wb', <path fill="#fff" fillRule="evenodd" d="M1.9 8.2h2.5L5.7 14l1.5-5.8h2.3l1.4 5.8 1.3-5.8h2.4l-2.4 8.5H9.8L8.3 11l-1.5 5.7H4.4zm12.9-2.9h2.5V9a3 3 0 0 1 2.2-.9c4.8 0 4.8 8.9 0 8.9a3 3 0 0 1-2.2-1v.7h-2.5zm2.4 7.2a1.8 2.1 0 1 0 3.6 0 1.8 2.1 0 1 0-3.6 0"/>],
  ['mts', <path fill="#fff" d="M4.6 6h2.3l1.8 3.6L10.4 6h2.2v6h-1.7V8.6l-1.6 3H8l-1.7-3V12H4.6zm8.9 0h6.2v1.5h-2.2V12h-1.8V7.5h-2.2zm6.2 9.1h-1.8q-.3-1-1.6-1c-2.1 0-2.1 3.6 0 3.6q1.3 0 1.6-1h1.8q-.4 2.3-3.5 2.3c-4.9 0-4.9-6.3 0-6.3q3.1 0 3.5 2.4"/>],
  ['vtb', <path fill="#009ce0" d="M7 6h14l-1.1 3H5.9zm-1.6 4.5h14l-1.1 3h-14zm-1.6 4.5h14l-1.1 3h-14z"/>],
  ['raiffeisen', <path fill="#2b2d33" d="m12 9.7-1.5-1.5.7-.7-2.9-2.9C6.5 2.8 3.5 5 3.4 8.2l.7-.7L7 10.4l.7-.7V7.6l.9.9v2.3L9.8 12l-5.9 5.8L6.2 20l5.8-5.7 5.8 5.7 2.3-2.2-5.9-5.8 1.2-1.2V8.5l.9-.9v2.1l.7.7 2.9-2.9.7.7C20.5 5 17.5 2.8 15.7 4.6l-2.9 2.9.7.7z"/>],
  ['tabby', <path fill="#111" d="M9 4.5h4.2v3H18v3.1h-4.8v1.2H18V15h-4.8c.1 1.8 1.7 2.1 4.8.8v3.4c-5.9 2.5-9-.2-9-4.2H6l-.1-3.2H9v-1.2H5.8l-.2-3.1H9z"/>],
  ['blueant', <path fill="none" stroke="#fff" strokeWidth="1.45" strokeLinejoin="miter" d="m8.2 3.2 2 2m3.6 0 2-2M12 3.2 8.6 6.6l3.4 3.5 3.5-3.5zM8 11l4 4 3.5 3.4-3.5 3.3-3.4-3.3L12 15M8 14l1.9-1.8M12 10l4 4m-1.9-1.9L16 10.2"/>],
  ['jamilup', <path fill="#fa133c" fillRule="evenodd" d="M2.5 8.5h3.1v4.4h1.6v2.6H2.5zm5.1 0h3v3.8q.6 1.1 1.2 0V8.5h3v4c0 4.5-7.2 4.5-7.2 0zm7.7 0h4c3.5 0 3.5 5.3 0 5.3h-1v1.7h-3zm3 2v1.3h.4c.9 0 .9-1.3 0-1.3z"/>],
  ['magnit', <path fill="#fff" d="M8 4h11v14h-2.6V6.5H8A1.5 1.5 0 0 0 6.5 8v9.5h7.6L16 20H4V8a4 4 0 0 1 4-4zm.3 4h2.3l1.5 2.5L13.5 8h1.8v7.9h-2.1v-4.1l-1.3 2.3-1.5-2.3v4.1H8.3Z"/>],
  ['vkusvill', <path fill="none" stroke="#fff" strokeWidth="3" strokeLinejoin="round" d="M3.3 7.1h4.6l3.9 9.9L16 7h1.2c3.2 0 3.1 4 .5 4.6 3.8 0 3.2 5.4-.7 5.4h-3"/>],
  ['gpn', <path fill="#fff" fillRule="evenodd" d="M12 1.5c-3.5 4.8-4 8.3-1.5 12-.6-3.3.8-5.8 1.5-6.9.7 1.1 2.1 3.6 1.5 6.9 2.5-3.7 2-7.2-1.5-12zm0 7.6q-2.4 4.1 0 6.1 2.4-2 0-6.1zM4.5 12h4.2c.2 2 1.5 3.5 3.3 4.2l4.8-4.2 2.6 2.7-7.1 6.2H4.5zm2.8 4.5v2.1h3.1z"/>],
  ['navio', <path fill="#fff" d="M4 17V7h3.7l8.4 8.1V7H20v10h-4L7.8 9v8z"/>],
  ['brandanalytics', <g fill="none" strokeWidth="1.85">
    <path stroke="#5881c1" d="M10 8a6.4 6.4 0 0 1 8.5 6.1V20m-2.6-.6A6.4 6.4 0 0 1 5.6 14v-3.2"/>
    <path stroke="#8ac549" d="M8.25 3.2V14a3.75 3.75 0 1 0 3.75-3.75A3.75 3.75 0 0 0 8.25 14"/>
  </g>],
  ['kokoc', <g fill="white">
    <path stroke="white" fill="none" strokeWidth="2" d="M7.4 7.4v9.2M7.4 12H12l4.6 4.6m-4.6-4.6 4.6-4.6"/>
    {[7.4,12,16.6].flatMap(x=>[7.4,12,16.6].map(y=>
      <circle key={x+'-'+y} cx={x} cy={y} r={x===12&&y!==12 || x===16.6&&y===12 ? 1.45 : 2.08}/>))}
    <path stroke="white" strokeWidth="2" strokeLinecap="round" d="M3 12h.1M21 12h-.1M12 3v.1M12 21v-.1"/>
  </g>],
  ['rshb', <g fill="#f8c243">
    <path d="M12 2q-3.6 4 0 7 3.6-3 0-7M6 4.8v4.4l5 4.2V9zm12 0v4.4l-5 4.2V9zm-12 6v4.1l5 4.2v-4zm12 0v4.1l-5 4.2v-4z"/>
    <path d="M3 9v6l7.8 6.4v-1.6l-6.3-5.3V10zm18 0v6l-7.8 6.4v-1.6l6.3-5.3V10z"/>
  </g>],
  ['aide', <path fill="#fff" fillRule="evenodd" d="M3.3 17.4 8 6.6h2.7l4.6 10.8h-3l-.9-2.3H7.2l-.9 2.3zm4.8-4.6h2.5L9.3 9.5zM16.5 7h3v2.4h-3zm0 3.4h3v7h-3z"/>],
  ['lbgroup', <path fill="#fff" fillRule="evenodd" d="M4 7h2.8v7.5h3.8V17H4zm7.6 0H16c4.2 0 4.7 3.7 2.5 4.8 3.2 1.1 2.3 5.2-2 5.2h-4.9zm2.6 2.1v1.8H16q1.9-.9 0-1.8zm0 3.8v2h2q2.2-1 0-2z"/>],
  ['headhunter', <g fill="white">
    {[0,8.7].map(x=><path key={x} transform={'translate('+x+' 0)'} d="M4 6h2v4.2C8 8.1 11.3 9 11.3 12v5.5H9.2V13c0-2.7-3.2-2.5-3.2.1v4.4H4z"/>)}
  </g>],
  ['amazon', <g>
    <path fill="white" fillRule="evenodd" d="M7.3 7c.8-4.3 9.7-4.3 9.7.7v5l.8 1.4-2.2 1.5-1.1-1.2c-4.5 3.5-9-.1-7-3.8 1-1.7 3.4-2 6.5-2.2v-.7c0-2-3.1-2.1-3.7-.1zm6.7 3.2c-2.1.1-3.6.7-3.6 2.2 0 2.6 3.6 1.8 3.6-1z"/>
    <path fill="#ff9900" d="M3 16q8 4 16 .3Q12 23 3 16m13.6-.1q4-1.5 4.1-.4Q21 17 19 19l.4-2.8z"/>
  </g>],
  ['rocketbank', <path fill="#fff" fillRule="evenodd" d="M8 16 6.7 14l-3.1-.6 3.9-4.1h2.1Q14 3.5 20.7 3.5q0 6.6-5.9 11v2.1l-4.1 3.8-.6-3.1L8 16zm5-7a2 2 0 1 0 4 0 2 2 0 1 0-4 0zm-5.6 8.3-2.1-.6L3 21l4.4-2z"/>],
  ['sputnik8', <path fill="#fff" fillRule="evenodd" d="M12 3c5.8 0 8.1 5.3 4 8.6C21 14.4 18.6 21 12 21S3 14.4 8 11.6C4 8.3 6.2 3 12 3zm0 3a2.1 2.2 0 1 0 0 4.4A2.1 2.2 0 1 0 12 6zm0 7a2.7 2.4 0 1 0 0 4.8A2.7 2.4 0 1 0 12 13z"/>],
])
