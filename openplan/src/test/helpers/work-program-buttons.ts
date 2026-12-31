import { fireEvent, screen } from "@testing-library/react";

type ButtonName = string | RegExp;

export const button = (name: ButtonName) => screen.getByRole("button", { name });
export const findButton = (name: ButtonName) => screen.findByRole("button", { name });
export const click = (name: ButtonName) => fireEvent.click(button(name));
