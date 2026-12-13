function getOverviewSubtitle(hasInvitations: boolean, hasWorkspaces: boolean) {
  if (hasInvitations)
    return "Здесь можно принять или отклонить приглашения команды.";
  if (hasWorkspaces)
    return "Ваши команды — в списке «Пространства». Переход в пространство пока недоступен.";
  return "Здесь будут ваши команды и приглашения к совместной работе.";
}

export { getOverviewSubtitle };
