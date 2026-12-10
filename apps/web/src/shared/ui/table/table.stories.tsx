import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

const members = [
  { name: "Анна Смирнова", email: "anna@orbital.team", role: "Владелец" },
  { name: "Максим Волков", email: "max@orbital.team", role: "Администратор" },
  { name: "Елена Ким", email: "elena@orbital.team", role: "Участник" },
];

const meta = {
  title: "UI/Table",
  component: Table,
  render: (args) => (
    <Table {...args}>
      <TableHeader>
        <TableRow>
          <TableHead>Имя и почта</TableHead>
          <TableHead>Роль</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((member) => (
          <TableRow key={member.email}>
            <TableCell>
              <div className="flex flex-col">
                <span>{member.name}</span>
                <span className="text-body-small text-muted-foreground">
                  {member.email}
                </span>
              </div>
            </TableCell>
            <TableCell>{member.role}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
} satisfies Meta<typeof Table>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithFooter: Story = {
  render: (args) => (
    <Table {...args}>
      <TableHeader>
        <TableRow>
          <TableHead>Роль</TableHead>
          <TableHead>Участников</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Владелец</TableCell>
          <TableCell>1</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>Администратор</TableCell>
          <TableCell>1</TableCell>
        </TableRow>
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Всего</TableCell>
          <TableCell>2</TableCell>
        </TableRow>
      </TableFooter>
      <TableCaption>Данные из макета, бэкенд ещё не подключён.</TableCaption>
    </Table>
  ),
};
