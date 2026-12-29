import PhoneProvider from './PhoneProvider.jsx';
import CallPopups from './CallPopups.jsx';
import PhoneIndicator from './PhoneIndicator.jsx';

// Teléfono del operador para el shell, igual en la web y en el escritorio.
export const phoneShellProps = {
  Wrapper: PhoneProvider,
  renderGlobals: ({ openRef }) => <CallPopups openRef={openRef} />,
  renderTopbarExtras: ({ go, hasPrivilege }) => <PhoneIndicator onOpen={hasPrivilege('make_calls') ? () => go('calls') : undefined} />,
};
